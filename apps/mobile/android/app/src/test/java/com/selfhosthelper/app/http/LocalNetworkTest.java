package com.selfhosthelper.app.http;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.UnknownHostException;
import org.junit.Test;

public class LocalNetworkTest {

    private static boolean isLocal(String address) throws UnknownHostException {
        return LocalNetwork.isLocal(InetAddress.getByName(address));
    }

    @Test
    public void knowsLocalAddresses() throws UnknownHostException {
        for (String address : new String[] { "10.0.2.2", "172.20.0.1", "192.168.1.5", "169.254.1.1", "100.64.0.1", "100.127.255.1", "fe80::1", "fd12::1" }) {
            assertEquals(address, true, isLocal(address));
        }
        for (String address : new String[] { "1.1.1.1", "100.63.0.1", "100.128.0.1", "172.32.0.1", "127.0.0.1", "2606:4700::1111" }) {
            assertEquals(address, false, isLocal(address));
        }
    }

    /** Nothing answers at a local address whose port 1 is closed; the failure is what's tested. */
    private static String codeAt(LocalNetwork network) {
        IOException error = assertThrows(IOException.class, () ->
            network.createSocket().connect(new InetSocketAddress("169.254.255.254", 1), 50)
        );
        return NetworkErrors.codeOf(error);
    }

    @Test
    public void asksFirstThenSaysItsDenied() {
        LocalNetwork network = new LocalNetwork(() -> false);
        assertEquals("LOCAL_NETWORK_ASK", codeAt(network));
        network.asked();
        assertEquals("LOCAL_NETWORK_DENIED", codeAt(network));
    }

    @Test
    public void staysOutOfTheWayOnceAllowed() {
        String code = codeAt(new LocalNetwork(() -> true));
        assertEquals(code, false, code.startsWith("LOCAL_NETWORK"));
    }
}
