package com.selfhosthelper.app.http;

import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.IOException;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.HttpUrl;
import okhttp3.Request;
import okhttp3.Response;
import okio.BufferedSource;

/**
 * HTTPS to engines for the shell's broker (ADR-0061): requests a page can't make, because the
 * engine allows no web origins and may only be known by its key. Answers stream, so live events
 * arrive as they are written.
 *
 * <p>{@code request} calls back with {@code head} once, {@code chunk} any number of times, then
 * {@code end} or {@code error}.
 */
@CapacitorPlugin(
    name = "EngineHttp",
    permissions = @Permission(alias = EngineHttpPlugin.LOCAL_NETWORK, strings = { EngineHttpPlugin.ACCESS_LOCAL_NETWORK })
)
public class EngineHttpPlugin extends Plugin {

    static final String LOCAL_NETWORK = "localNetwork";
    static final String ACCESS_LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK";
    /** Android 17: the first to ask before an app reaches devices on the local network. */
    private static final int ASKS_FOR_LOCAL_NETWORK = 37;

    private static final int CHUNK = 64 * 1024;
    /** Methods OkHttp refuses to send without a body, however empty. */
    private static final Set<String> NEEDS_BODY = Set.of("POST", "PUT", "PATCH");

    private final LocalNetwork localNetwork = new LocalNetwork(this::mayReachLocalNetwork);
    private final EngineClients clients = new EngineClients(localNetwork);
    private final Map<String, Call> running = new ConcurrentHashMap<>();

    @PluginMethod(returnType = PluginMethod.RETURN_CALLBACK)
    public void request(PluginCall call) {
        String id = call.getString("id");
        HttpUrl url = HttpUrl.parse(call.getString("url", ""));
        if (id == null || url == null || !url.isHttps()) {
            call.reject("Engines are reached over https://", "ERR_INVALID_URL");
            return;
        }
        Request request;
        try {
            request = build(call, url);
        } catch (IllegalArgumentException error) {
            call.reject(error.getMessage(), "ERR_INVALID_ARG_VALUE");
            return;
        }
        call.setKeepAlive(true);
        Call http = clients.get(call.getString("fingerprint")).newCall(request);
        running.put(id, http);
        http.enqueue(
            new Callback() {
                @Override
                public void onFailure(@NonNull Call ignored, @NonNull IOException error) {
                    fail(id, call, http, error);
                }

                @Override
                public void onResponse(@NonNull Call ignored, @NonNull Response response) {
                    try (response) {
                        call.resolve(head(response));
                        BufferedSource source = response.body().source();
                        byte[] buffer = new byte[CHUNK];
                        for (int read; (read = source.read(buffer)) != -1; ) {
                            JSObject chunk = new JSObject();
                            chunk.put("type", "chunk");
                            chunk.put("data", Base64.encodeToString(buffer, 0, read, Base64.NO_WRAP));
                            call.resolve(chunk);
                        }
                        JSObject end = new JSObject();
                        end.put("type", "end");
                        finish(id, call, end);
                    } catch (IOException error) {
                        fail(id, call, http, error);
                    }
                }
            }
        );
    }

    /** Drop a request, or stop reading its answer. */
    @PluginMethod
    public void cancel(PluginCall call) {
        Call http = running.get(call.getString("id", ""));
        if (http != null) http.cancel();
        call.resolve();
    }

    /** Ask to reach devices on the local network, after a request failed with LOCAL_NETWORK_ASK. */
    @PluginMethod
    public void askForLocalNetwork(PluginCall call) {
        if (mayReachLocalNetwork()) call.resolve();
        else requestPermissionForAlias(LOCAL_NETWORK, call, "localNetworkAnswered");
    }

    @PermissionCallback
    private void localNetworkAnswered(PluginCall call) {
        localNetwork.asked();
        call.resolve();
    }

    private boolean mayReachLocalNetwork() {
        return (
            Build.VERSION.SDK_INT < ASKS_FOR_LOCAL_NETWORK ||
            ContextCompat.checkSelfPermission(getContext(), ACCESS_LOCAL_NETWORK) == PackageManager.PERMISSION_GRANTED
        );
    }

    @Override
    protected void handleOnDestroy() {
        clients.cancelAll();
    }

    private static Request build(PluginCall call, HttpUrl url) {
        String method = call.getString("method", "GET");
        Request.Builder builder = new Request.Builder().url(url);
        String contentType = null;
        JSObject headers = call.getObject("headers", new JSObject());
        for (Iterator<String> names = headers.keys(); names.hasNext(); ) {
            String name = names.next();
            String value = headers.getString(name, "");
            if (name.equalsIgnoreCase("content-type")) contentType = value;
            else builder.header(name, value);
        }
        String body = call.getString("body");
        OnceBody payload = null;
        if (body != null) payload = new OnceBody(Base64.decode(body, Base64.NO_WRAP), contentType);
        else if (NEEDS_BODY.contains(method)) payload = new OnceBody(new byte[0], contentType);
        return builder.method(method, payload).build();
    }

    private static JSObject head(Response response) {
        JSObject headers = new JSObject();
        for (String name : response.headers().names()) headers.put(name, String.join(", ", response.headers(name)));
        JSObject head = new JSObject();
        head.put("type", "head");
        head.put("status", response.code());
        head.put("headers", headers);
        return head;
    }

    private void fail(String id, PluginCall call, Call http, IOException error) {
        JSObject result = new JSObject();
        result.put("type", "error");
        result.put("code", http.isCanceled() ? "ABORT_ERR" : NetworkErrors.codeOf(error));
        result.put("message", String.valueOf(error.getMessage()));
        finish(id, call, result);
    }

    /** The last message: the page's callback is forgotten with it. */
    private void finish(String id, PluginCall call, JSObject last) {
        running.remove(id);
        call.setKeepAlive(false);
        call.resolve(last);
    }
}
