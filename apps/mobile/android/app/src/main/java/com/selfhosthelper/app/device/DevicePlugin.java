package com.selfhosthelper.app.device;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import androidx.annotation.NonNull;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.selfhosthelper.app.MainActivity;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;
import org.json.JSONObject;

/** What the shell needs to know about this phone, and files saved from the page. */
@CapacitorPlugin(name = "Device")
public class DevicePlugin extends Plugin {

    private ConnectivityManager.NetworkCallback networks;
    /** The file being saved; one at a time, as the system's "save as" screen is. */
    private OutputStream saving;
    /** Read from the page's thread. */
    private volatile float textScale = 1;

    @Override
    public void load() {
        networks = new ConnectivityManager.NetworkCallback() {
            /** The network the app started on isn't a change. */
            private boolean first = true;

            @Override
            public void onAvailable(@NonNull Network network) {
                if (!first) notifyListeners("networkChange", new JSObject());
                first = false;
            }
        };
        connectivity().registerDefaultNetworkCallback(networks);
        followTextSize();
    }

    /**
     * WebView enlarges text by the system's text size and nothing around it, so words outgrow their
     * buttons and rows. The page does it instead, for everything at once (client-ui's
     * lib/device/phone.ts). Plugins load before the page does, so it knows from the first frame.
     */
    private void followTextSize() {
        textScale = getContext().getResources().getConfiguration().fontScale;
        getBridge().getWebView().getSettings().setTextZoom(100);
        getBridge().getWebView().addJavascriptInterface(new TextSize(), "SelfHostText");
    }

    private final class TextSize {

        @JavascriptInterface
        public float scale() {
            return textScale;
        }
    }

    @Override
    protected void handleOnConfigurationChanged(Configuration configuration) {
        if (configuration.fontScale == textScale) return;
        textScale = configuration.fontScale;
        notifyListeners("textScaleChange", new JSObject());
    }

    @Override
    protected void handleOnDestroy() {
        connectivity().unregisterNetworkCallback(networks);
        close();
    }

    /** The page has painted: take the splash screen away. */
    @PluginMethod
    public void ready(PluginCall call) {
        if (getActivity() instanceof MainActivity activity) activity.pageReady();
        call.resolve();
    }

    /** The name its owner gave this phone, else its model. */
    @PluginMethod
    public void info(PluginCall call) {
        String name = Settings.Global.getString(getContext().getContentResolver(), Settings.Global.DEVICE_NAME);
        if (name == null || name.isBlank()) {
            name = Build.MODEL.toLowerCase().startsWith(Build.MANUFACTURER.toLowerCase())
                ? Build.MODEL
                : Build.MANUFACTURER + " " + Build.MODEL;
        }
        JSObject result = new JSObject();
        result.put("name", name);
        call.resolve(result);
    }

    /** Text on the clipboard, asked for by a tap on Paste. Null when there is none. */
    @PluginMethod
    public void readClipboard(PluginCall call) {
        ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        ClipData clip = clipboard.getPrimaryClip();
        CharSequence text = clip == null || clip.getItemCount() == 0 ? null : clip.getItemAt(0).coerceToText(getContext());
        JSObject result = new JSObject();
        result.put("text", text == null ? JSONObject.NULL : text.toString());
        call.resolve(result);
    }

    /** Ask where to save a file. {@code saved} is false when the person changed their mind. */
    @PluginMethod
    public void createFile(PluginCall call) {
        String name = call.getString("name", "file");
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(typeOf(name))
            .putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, intent, "fileCreated");
    }

    /**
     * The type Android itself gives that file name. With any other, it adds an ending of its own:
     * "logs.ndjson" would be saved as "logs.ndjson.txt".
     */
    private static String typeOf(String name) {
        String ending = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ending);
        return type == null ? "application/octet-stream" : type;
    }

    @ActivityCallback
    private void fileCreated(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        JSObject answer = new JSObject();
        try {
            close();
            if (uri != null) saving = getContext().getContentResolver().openOutputStream(uri, "wt");
            answer.put("saved", saving != null);
            call.resolve(answer);
        } catch (IOException error) {
            call.reject("Couldn't open that file: " + error.getMessage());
        }
    }

    /** Add base64 bytes to the file {@code createFile} opened; {@code last} finishes it. */
    @PluginMethod
    public void writeFile(PluginCall call) {
        try {
            if (saving == null) throw new IOException("no file is open");
            saving.write(Base64.decode(call.getString("data", ""), Base64.NO_WRAP));
            if (call.getBoolean("last", false)) {
                OutputStream done = saving;
                saving = null;
                done.close();
            }
            call.resolve();
        } catch (IOException error) {
            close();
            call.reject("Couldn't save the file: " + error.getMessage());
        }
    }

    private void close() {
        if (saving == null) return;
        try {
            saving.close();
        } catch (IOException ignored) {
            // it was being given up on
        }
        saving = null;
    }

    private ConnectivityManager connectivity() {
        return (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
    }
}
