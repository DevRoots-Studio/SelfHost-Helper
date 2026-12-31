package com.selfhosthelper.app.storage;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import org.json.JSONObject;

/** Where the shell keeps saved workspaces and their refresh tokens (ADR-0061). */
@CapacitorPlugin(name = "SecretStore")
public class SecretStorePlugin extends Plugin {

    private SealedFile file;

    @Override
    public void load() {
        file = new SealedFile(new File(getContext().getNoBackupFilesDir(), "connections.sealed"), "connections");
    }

    /**
     * {@code value} is null when nothing is saved. {@code lost} says something was, but this phone
     * can't open it anymore. Rejects while the Keystore can't answer: what's saved is still good.
     */
    @PluginMethod
    public void read(PluginCall call) {
        JSObject result = new JSObject();
        try {
            String value = file.read();
            result.put("value", value == null ? JSONObject.NULL : value);
            result.put("lost", false);
        } catch (SealedFile.Lost lost) {
            file.delete();
            result.put("value", JSONObject.NULL);
            result.put("lost", true);
        } catch (Exception error) {
            call.reject("Couldn't open the saved workspaces: " + error.getMessage(), "KEYSTORE_UNAVAILABLE");
            return;
        }
        call.resolve(result);
    }

    /** Resolves once it is on disk. */
    @PluginMethod
    public void write(PluginCall call) {
        try {
            file.write(call.getString("value", ""));
            call.resolve();
        } catch (Exception error) {
            call.reject("Couldn't save the workspaces: " + error.getMessage(), "KEYSTORE_UNAVAILABLE");
        }
    }
}
