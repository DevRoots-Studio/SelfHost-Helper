package com.selfhosthelper.app.http;

import java.io.IOException;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketAddress;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import javax.net.SocketFactory;

/**
 * From Android 17 on, an app needs the person's permission to reach devices on their own network,
 * and without it connections there just time out. This names that failure instead: {@code
 * LOCAL_NETWORK_ASK} before the first try, so the page can ask, then {@code LOCAL_NETWORK_DENIED}
 * if the address still doesn't answer. Addresses on the internet never need it.
 */
final class LocalNetwork extends SocketFactory {

    static final class Blocked extends IOException {

        final String code;

        Blocked(String code, IOException cause) {
            super("This app may not reach devices on the local network", cause);
            this.code = code;
        }
    }

    private static final long ANSWER_LASTS = TimeUnit.SECONDS.toNanos(30);

    private final BooleanSupplier allowed;
    /** When the person last answered, by {@link System#nanoTime}; null before they were asked. */
    private volatile Long answeredAt;

    /** {@code allowed}: whether the permission is granted, or not needed on this Android. */
    LocalNetwork(BooleanSupplier allowed) {
        this.allowed = allowed;
    }

    void asked() {
        answeredAt = System.nanoTime();
    }

    /** One answer covers the requests around it. Later ones may ask again, as Android allows once. */
    private boolean justAsked() {
        Long at = answeredAt;
        return at != null && System.nanoTime() - at < ANSWER_LASTS;
    }

    @Override
    public Socket createSocket() {
        return new Socket() {
            @Override
            public void connect(SocketAddress endpoint, int timeout) throws IOException {
                boolean blocked =
                    endpoint instanceof InetSocketAddress to && isLocal(to.getAddress()) && !allowed.getAsBoolean();
                if (!blocked) {
                    super.connect(endpoint, timeout);
                    return;
                }
                if (!justAsked()) throw new Blocked("LOCAL_NETWORK_ASK", null);
                try {
                    // A VPN's addresses can look local and still be allowed.
                    super.connect(endpoint, timeout);
                } catch (IOException error) {
                    throw new Blocked("LOCAL_NETWORK_DENIED", error);
                }
            }
        };
    }

    /** Private, link-local, carrier-grade NAT (100.64/10) and unique local (fc00::/7) addresses. */
    static boolean isLocal(InetAddress address) {
        if (address == null || address.isLoopbackAddress()) return false;
        if (address.isSiteLocalAddress() || address.isLinkLocalAddress()) return true;
        byte[] bytes = address.getAddress();
        if (address instanceof Inet6Address) return (bytes[0] & 0xfe) == 0xfc;
        return (bytes[0] & 0xff) == 100 && (bytes[1] & 0xc0) == 64;
    }

    // OkHttp only makes unconnected sockets.
    @Override
    public Socket createSocket(String host, int port) {
        throw new UnsupportedOperationException();
    }

    @Override
    public Socket createSocket(String host, int port, InetAddress localHost, int localPort) {
        throw new UnsupportedOperationException();
    }

    @Override
    public Socket createSocket(InetAddress host, int port) {
        throw new UnsupportedOperationException();
    }

    @Override
    public Socket createSocket(InetAddress host, int port, InetAddress localHost, int localPort) {
        throw new UnsupportedOperationException();
    }
}
