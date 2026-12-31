package com.selfhosthelper.app.http;

import java.security.GeneralSecurityException;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import javax.net.SocketFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import okhttp3.ConnectionSpec;
import okhttp3.Dispatcher;
import okhttp3.OkHttpClient;

/**
 * One HTTP client per way of trusting an engine: the phone's certificate authorities for engines
 * behind a tunnel or a domain (ADR-0060), or the single key in the invite for direct ones
 * (ADR-0010). Connections are never shared between the two.
 */
final class EngineClients {

    private final OkHttpClient trusted;
    private final Map<String, OkHttpClient> pinned = new ConcurrentHashMap<>();

    EngineClients(SocketFactory sockets) {
        this(new OkHttpClient.Builder().socketFactory(sockets).build());
    }

    /** {@code base} lets tests bring their own certificate authority. */
    EngineClients(OkHttpClient base) {
        Dispatcher dispatcher = new Dispatcher();
        // Every open workspace keeps an event stream; OkHttp's default is 5 requests per host.
        dispatcher.setMaxRequestsPerHost(64);
        trusted = base
            .newBuilder()
            .dispatcher(dispatcher)
            .connectionSpecs(java.util.List.of(ConnectionSpec.MODERN_TLS))
            // An engine is one origin: a redirect would carry the token somewhere else.
            .followRedirects(false)
            .followSslRedirects(false)
            .connectTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            // Some procedures work for minutes before answering; the page watches event streams.
            .readTimeout(10, TimeUnit.MINUTES)
            .build();
    }

    OkHttpClient get(String fingerprint) {
        if (fingerprint == null) return trusted;
        return pinned.computeIfAbsent(fingerprint, this::pin);
    }

    void cancelAll() {
        trusted.dispatcher().cancelAll();
    }

    private OkHttpClient pin(String fingerprint) {
        try {
            PinnedTrustManager trust = new PinnedTrustManager(fingerprint);
            SSLContext context = SSLContext.getInstance("TLS");
            context.init(null, new TrustManager[] { trust }, null);
            return trusted
                .newBuilder()
                .sslSocketFactory(context.getSocketFactory(), trust)
                // The key is the identity; the certificate doesn't name the address.
                .hostnameVerifier((host, session) -> true)
                .connectionPool(new okhttp3.ConnectionPool())
                .build();
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException(error);
        }
    }
}
