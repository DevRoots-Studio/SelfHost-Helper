package com.selfhosthelper.app;

import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import androidx.activity.EdgeToEdge;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.selfhosthelper.app.device.DevicePlugin;
import com.selfhosthelper.app.http.EngineHttpPlugin;
import com.selfhosthelper.app.storage.SecretStorePlugin;

/** Shows the interface (apps/client-ui) and gives its shell what a page can't do (ADR-0061). */
public class MainActivity extends BridgeActivity {

    /** Show the page even if it never says it's ready. */
    private static final long SPLASH_AT_MOST_MS = 6000;

    private volatile boolean pageReady = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        long started = SystemClock.uptimeMillis();
        SplashScreen
            .installSplashScreen(this)
            .setKeepOnScreenCondition(() -> !pageReady && SystemClock.uptimeMillis() - started < SPLASH_AT_MOST_MS);
        forgetOldLink(savedInstanceState);
        registerPlugin(EngineHttpPlugin.class);
        registerPlugin(SecretStorePlugin.class);
        registerPlugin(DevicePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    public void pageReady() {
        pageReady = true;
    }

    /**
     * An app opened again from the recent ones gets the intent that first started it. An invite
     * link in there was dealt with back then.
     */
    private void forgetOldLink(Bundle savedInstanceState) {
        Intent intent = getIntent();
        if (intent == null || intent.getData() == null) return;
        boolean again = savedInstanceState != null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (again) setIntent(new Intent(Intent.ACTION_MAIN));
    }
}
