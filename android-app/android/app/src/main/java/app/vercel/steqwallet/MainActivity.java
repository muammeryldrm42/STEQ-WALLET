package app.vercel.steqwallet;

import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // No screenshots, no screen recording and no picture in the list of open apps: the recovery words can be on the screen.
        // The testnet trial allows them, so that a tester can show what he sees.
        if (!getResources().getBoolean(R.bool.trial)) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        registerPlugin(SteqNative.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        WebView view = getBridge().getWebView();
        // No other app draws over the wallet, to hide what is approved or to catch the password.
        // Android before 12 cannot take such windows away: there, a touch that goes through one does nothing.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) getWindow().setHideOverlayWindows(true);
        else view.setFilterTouchesWhenObscured(true);
        // Android 14 and later: only accessibility services that are real aids, like TalkBack, may read this screen
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) view.setAccessibilityDataSensitive(View.ACCESSIBILITY_DATA_SENSITIVE_YES);
    }
}
