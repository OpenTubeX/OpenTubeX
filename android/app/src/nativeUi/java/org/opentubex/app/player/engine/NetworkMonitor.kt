package org.opentubex.app.player.engine

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import androidx.core.content.edit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.opentubex.app.PlayerPlatform

/** The network that the player loads from. */
internal data class NetworkState(
    val isOnline: Boolean = true,
    val isMetered: Boolean = false,
    val isRoaming: Boolean = false,
    /** Tells mobile data, Wi-Fi and others apart. */
    val type: String = "unknown",
    /** Changes with every other network, which usually means another IP address. */
    val id: Long = 0,
)

/** Follows the default network for as long as the process lives. */
internal class NetworkMonitor(private val context: Context) {
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    private val mutableState = MutableStateFlow(read(connectivity.activeNetwork))
    val state: StateFlow<NetworkState> = mutableState.asStateFlow()

    private val listenForRoaming = PlayerPlatform.followRoaming(context) { mutableState.value = read(connectivity.activeNetwork) }

    init {
        listenForRoaming()
        connectivity.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                mutableState.value = read(network, networkCapabilities)
            }

            override fun onAvailable(network: Network) = listenForRoaming()

            override fun onLost(network: Network) {
                mutableState.value = mutableState.value.copy(isOnline = false)
            }
        }, Handler(Looper.getMainLooper()))
    }

    private fun read(network: Network?, known: NetworkCapabilities? = connectivity.getNetworkCapabilities(network)): NetworkState {
        if (network == null || known == null) return NetworkState(isOnline = false)
        return NetworkState(
            isOnline = true,
            isMetered = !known.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED),
            isRoaming = PlayerPlatform.isRoaming(context, network, known),
            type = when {
                known.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
                known.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
                known.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
                else -> "other"
            },
            id = network.networkHandle,
        )
    }
}

/**
 * The bandwidth that automatic quality measured last on this kind of
 * connection, so that the next video starts at a quality that fits it.
 */
internal class BandwidthMemory(context: Context) {
    private val preferences = context.getSharedPreferences("player-bandwidth", Context.MODE_PRIVATE)

    /** Bits per second, null without a recent measurement. */
    fun load(type: String, now: Long = System.currentTimeMillis()): Long? {
        val savedAt = preferences.getLong("savedAt", 0)
        // A connection's speed changes over the day, so an older measurement says little.
        if (preferences.getString("type", null) != type || now - savedAt !in 0 until MAX_AGE_MS) return null
        return preferences.getLong("bitsPerSecond", 0).takeIf { it > 0 }
    }

    fun save(bitsPerSecond: Long, type: String, now: Long = System.currentTimeMillis()) {
        if (bitsPerSecond <= 0) return
        preferences.edit {
            putLong("bitsPerSecond", bitsPerSecond)
            putString("type", type)
            putLong("savedAt", now)
        }
    }

    private companion object {
        const val MAX_AGE_MS = 60 * 60 * 1000L
    }
}
