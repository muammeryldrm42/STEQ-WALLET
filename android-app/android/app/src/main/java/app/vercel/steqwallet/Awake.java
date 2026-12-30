package app.vercel.steqwallet;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;

/**
 * Android stops an app that is not in front, and every timer in it. This is Android's own alarm, which wakes the app for the
 * two things that may not wait until the user comes back: the auto-lock, and taking recovery words off the clipboard.
 * Android rings it at the time asked for or some minutes later, never earlier. No other app can call it (exported=false).
 */
public class Awake extends BroadcastReceiver {

    static final String LOCK = "lock";
    static final String WORDS = "words";

    private static PendingIntent intent(Context context, String what) {
        Intent intent = new Intent(context, Awake.class).setAction(what);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static void in(Context context, String what, long ms) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + ms, intent(context, what));
    }

    static void cancel(Context context, String what) {
        ((AlarmManager) context.getSystemService(Context.ALARM_SERVICE)).cancel(intent(context, what));
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (WORDS.equals(intent.getAction())) {
            SteqNative.emptyClipboard(context);
        } else if (LOCK.equals(intent.getAction())) {
            // the app stays awake until this is finished
            PendingResult result = goAsync();
            SteqNative.lockNow(result::finish);
        }
    }
}
