package dev.lulu.knoxspeak;

import zombie.network.packets.service.PlayerTimeoutPacket;

// kept out of PlayerLeftPatch, see there
final class PlayerLeftSelfTest {
    private static boolean done;

    private PlayerLeftSelfTest() {
    }

    // once, on the game thread while connected. If the patch is missing, the original runs with onlineId -1,
    // which only removes id -1 from two maps.
    static void run() {
        if (done) return;
        done = true;

        try {
            PlayerTimeoutPacket p = new PlayerTimeoutPacket();
            PlayerLeftPatch.setProbe(p);
            p.processClient(null);
        } catch (RuntimeException e) {
            Log.warn("player-left hook self-test failed: " + e);
        } finally {
            PlayerLeftPatch.setProbe(null);
        }

        if (PlayerLeftPatch.applied()) Log.info("player-left hook applied");
        else Log.warn("player-left hook failed to apply");
    }
}
