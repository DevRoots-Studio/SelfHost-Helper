package com.selfhosthelper.app.http;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import java.io.IOException;
import javax.net.SocketFactory;
import mockwebserver3.MockResponse;
import mockwebserver3.MockWebServer;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.tls.HandshakeCertificates;
import okhttp3.tls.HeldCertificate;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

public class EngineClientsTest {

    /** As engines make theirs: self-signed, and not naming the address they are reached at. */
    private final HeldCertificate engine = new HeldCertificate.Builder().commonName("selfhost-helper").build();
    private final MockWebServer server = new MockWebServer();

    @Before
    public void start() throws IOException {
        server.useHttps(new HandshakeCertificates.Builder().heldCertificate(engine).build().sslSocketFactory());
        server.start();
    }

    @After
    public void stop() {
        server.close();
    }

    private Request.Builder request() {
        return new Request.Builder().url(server.url("/api/hello"));
    }

    @Test
    public void talksToTheEngineWithThePinnedKey() throws IOException {
        server.enqueue(new MockResponse.Builder().body("hi").build());
        String key = PinnedTrustManager.fingerprintOf(engine.certificate());
        try (Response response = new EngineClients(SocketFactory.getDefault()).get(key).newCall(request().build()).execute()) {
            assertEquals("hi", response.body().string());
        }
    }

    @Test
    public void sendsNothingToAnotherKey() {
        String other = PinnedTrustManager.fingerprintOf(new HeldCertificate.Builder().build().certificate());
        Request secret = request().header("authorization", "Bearer sha_secret").build();
        IOException error = assertThrows(
            IOException.class,
            () -> new EngineClients(SocketFactory.getDefault()).get(other).newCall(secret).execute()
        );
        assertEquals("PIN_MISMATCH", NetworkErrors.codeOf(error));
        assertEquals(0, server.getRequestCount());
    }

    @Test
    public void refusesASelfSignedCertificateWithoutAKey() {
        IOException error = assertThrows(
            IOException.class,
            () -> new EngineClients(SocketFactory.getDefault()).get(null).newCall(request().build()).execute()
        );
        assertEquals("CERT_INVALID", NetworkErrors.codeOf(error));
        assertEquals(0, server.getRequestCount());
    }

    @Test
    public void trustsAuthoritiesForTunnels() throws IOException {
        HeldCertificate authority = new HeldCertificate.Builder().certificateAuthority(0).build();
        HeldCertificate leaf = new HeldCertificate.Builder()
            .signedBy(authority)
            .addSubjectAlternativeName(server.getHostName())
            .build();
        HandshakeCertificates phone = new HandshakeCertificates.Builder()
            .addTrustedCertificate(authority.certificate())
            .build();
        OkHttpClient base = new OkHttpClient.Builder()
            .sslSocketFactory(phone.sslSocketFactory(), phone.trustManager())
            .build();
        try (MockWebServer tunnel = new MockWebServer()) {
            tunnel.useHttps(new HandshakeCertificates.Builder().heldCertificate(leaf).build().sslSocketFactory());
            tunnel.enqueue(new MockResponse.Builder().code(302).addHeader("location", "https://elsewhere.example/").build());
            tunnel.start();
            Request request = new Request.Builder().url(tunnel.url("/")).build();
            // A redirect is an answer, not somewhere to follow with a token.
            try (Response response = new EngineClients(base).get(null).newCall(request).execute()) {
                assertEquals(302, response.code());
            }
        }
    }

    @Test
    public void namesNetworkFailuresLikeNode() throws IOException {
        int port = server.getPort();
        server.close();
        Request gone = new Request.Builder().url("https://127.0.0.1:" + port + "/").build();
        IOException refused = assertThrows(IOException.class, () -> new EngineClients(SocketFactory.getDefault()).get(null).newCall(gone).execute());
        assertEquals("ECONNREFUSED", NetworkErrors.codeOf(refused));

        Request nowhere = new Request.Builder().url("https://engine.invalid/").build();
        IOException unknown = assertThrows(IOException.class, () -> new EngineClients(SocketFactory.getDefault()).get(null).newCall(nowhere).execute());
        assertEquals("ENOTFOUND", NetworkErrors.codeOf(unknown));
    }

    @Test
    public void neverSendsABodyTwice() {
        assertEquals(true, new OnceBody(new byte[0], null).isOneShot());
    }
}
