package app.vercel.steqwallet;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;
import android.os.Process;
import androidx.activity.OnBackPressedCallback;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import java.util.Iterator;

/**
 * What the wallet needs from the phone: a place to keep its items, the clipboard, the back button, and a call when the auto-lock is due.
 *
 * The items are in a database in the app's private folder, which no other app can read. The recovery words are in it only
 * the way the extension keeps them too: sealed with the wallet password (Argon2id and AES-256-GCM).
 */
@CapacitorPlugin(name = "SteqNative")
public class SteqNative extends Plugin {

    /** A row of more than 2 MB cannot be read in one go, so long values are read in pieces. */
    private static final int PIECE = 400_000;

    private static final class Items extends SQLiteOpenHelper {

        Items(Context context) {
            super(context, "steq.db", null, 1);
        }

        @Override
        public void onConfigure(SQLiteDatabase db) {
            // a write counts only once it is on the disk, also when the battery runs out right after it
            db.execSQL("PRAGMA synchronous = FULL");
        }

        @Override
        public void onCreate(SQLiteDatabase db) {
            db.execSQL("CREATE TABLE items (name TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)");
        }

        @Override
        public void onUpgrade(SQLiteDatabase db, int from, int to) {}
    }

    private Items items;

    @Override
    public void load() {
        items = new Items(getContext().getApplicationContext());
        running = new WeakReference<>(this);
        getActivity()
            .getOnBackPressedDispatcher()
            .addCallback(
                getActivity(),
                new OnBackPressedCallback(true) {
                    @Override
                    public void handleOnBackPressed() {
                        if (hasListeners("back")) notifyListeners("back", new JSObject());
                        else getActivity().moveTaskToBack(true);
                    }
                }
            );
    }

    /** All items, as they were saved: { items: { name: json } }. */
    @PluginMethod
    public void read(PluginCall call) {
        try {
            SQLiteDatabase db = items.getWritableDatabase();
            JSObject all = new JSObject();
            try (Cursor names = db.rawQuery("SELECT name, length(value) FROM items", null)) {
                while (names.moveToNext()) {
                    String name = names.getString(0);
                    int length = names.getInt(1);
                    StringBuilder value = new StringBuilder(length);
                    for (int from = 1; from <= length; from += PIECE) {
                        String[] args = { String.valueOf(from), String.valueOf(PIECE), name };
                        try (Cursor piece = db.rawQuery("SELECT substr(value, CAST(? AS INTEGER), CAST(? AS INTEGER)) FROM items WHERE name = ?", args)) {
                            if (piece.moveToFirst()) value.append(piece.getString(0));
                        }
                    }
                    all.put(name, value.toString());
                }
            }
            JSObject result = new JSObject();
            result.put("items", all);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("the phone's storage did not answer", e);
        }
    }

    private interface Change {
        void apply(SQLiteDatabase db) throws Exception;
    }

    /** All of a change, or nothing of it. */
    private void change(PluginCall call, Change change) {
        try {
            SQLiteDatabase db = items.getWritableDatabase();
            db.beginTransaction();
            try {
                change.apply(db);
                db.setTransactionSuccessful();
            } finally {
                db.endTransaction();
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("the phone did not save it. Is its storage full?", e);
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        JSObject put = call.getObject("items", new JSObject());
        change(call, db -> {
            for (Iterator<String> names = put.keys(); names.hasNext(); ) {
                String name = names.next();
                ContentValues row = new ContentValues();
                row.put("name", name);
                row.put("value", put.getString(name));
                if (db.insertWithOnConflict("items", null, row, SQLiteDatabase.CONFLICT_REPLACE) < 0) throw new IllegalStateException("not written");
            }
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        JSArray keys = call.getArray("keys", new JSArray());
        change(call, db -> {
            for (int i = 0; i < keys.length(); i++) db.delete("items", "name = ?", new String[] { keys.getString(i) });
        });
    }

    @PluginMethod
    public void clear(PluginCall call) {
        change(call, db -> db.delete("items", null, null));
    }

    // ---------- the clipboard ----------

    /** How long copied recovery words stay on the clipboard. The page has the same limit, but its timers stop when the app is not in front. */
    private static final long WORDS_MS = 30_000;

    /** Copies text. Recovery words are marked as sensitive, so that Android does not show them on the screen, and they are taken off again. */
    @PluginMethod
    public void copy(PluginCall call) {
        String text = call.getString("text", "");
        Awake.cancel(getContext(), Awake.WORDS);
        if (text.isEmpty()) {
            emptyClipboard(getContext());
            call.resolve();
            return;
        }
        ClipData clip = ClipData.newPlainText("STEQ", text);
        if (text.trim().split("\\s+").length >= 12) {
            PersistableBundle extras = new PersistableBundle();
            extras.putBoolean(Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ? ClipDescription.EXTRA_IS_SENSITIVE : "android.content.extra.IS_SENSITIVE", true);
            clip.getDescription().setExtras(extras);
            Awake.in(getContext(), Awake.WORDS, WORDS_MS);
        }
        ((ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(clip);
        call.resolve();
    }

    static void emptyClipboard(Context context) {
        ClipboardManager clipboard = (ClipboardManager) context.getSystemService(Context.CLIPBOARD_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) clipboard.clearPrimaryClip();
        else clipboard.setPrimaryClip(ClipData.newPlainText("", ""));
    }

    // ---------- the auto-lock of an app that is not in front ----------

    /** The plugin of the running app, for Awake. Nothing is held in memory, and nothing has to be locked, when there is none. */
    private static WeakReference<SteqNative> running = new WeakReference<>(null);

    private boolean answered;

    /** The app leaves the front: Android soon stops it, and its timers with it. So Android is asked to wake it when the auto-lock is due. */
    @PluginMethod
    public void lockIn(PluginCall call) {
        Awake.in(getContext(), Awake.LOCK, Math.max(0, call.getInt("ms", 0)));
        call.resolve();
    }

    /** The app is in front again, and keeps the time itself. */
    @PluginMethod
    public void front(PluginCall call) {
        Awake.cancel(getContext(), Awake.LOCK);
        call.resolve();
    }

    /** The page has done what was due. */
    @PluginMethod
    public void locked(PluginCall call) {
        answered = true;
        call.resolve();
    }

    /** Has the page lock the wallet. If it does not answer in time, the app is ended instead: that takes the words out of the memory too. */
    static void lockNow(Runnable done) {
        SteqNative app = running.get();
        if (app == null) {
            done.run();
            return;
        }
        app.answered = false;
        app.notifyListeners("due", new JSObject());
        new Handler(Looper.getMainLooper()).postDelayed(
            () -> {
                boolean inFront = app.getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED);
                done.run();
                if (!app.answered && !inFront) Process.killProcess(Process.myPid());
            },
            6_000
        );
    }

    @Override
    protected void handleOnDestroy() {
        if (running.get() == this) running.clear();
    }

    /** Back on the first screen: the app goes behind the others and stays as it is until the auto-lock. */
    @PluginMethod
    public void leave(PluginCall call) {
        getActivity().runOnUiThread(() -> getActivity().moveTaskToBack(true));
        call.resolve();
    }
}
