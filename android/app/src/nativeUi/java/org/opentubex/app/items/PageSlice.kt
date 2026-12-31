package org.opentubex.app.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.encodeToJsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.LastPage
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.pages.PageState

/** Names this page to the core, for the `page` of slices and methods. Another page of the same screen adds a [part]. */
fun PageState.coreId(part: String = ""): String = if (part.isEmpty()) key else "$key/$part"

@PublishedApi
internal class SliceHolder : ViewModel() {
    var value: Any? by mutableStateOf(null)
}

/**
 * A slice of the core that a page shows, null until it answered for the first
 * time. It runs only while the page is on screen. The last value stays with the
 * page, so that coming back to it shows it at once, with its scroll position.
 *
 * @param key names what the slice shows. Changing [input] under the same key,
 *   such as the selected tab, keeps the old value until the new one arrives.
 */
@Composable
inline fun <reified Input, reified Value : Any> rememberPageSlice(name: String, input: Input, key: String? = null): Value? {
    // Inputs are compared by what they say, as callers create them anew each time.
    val encoded = Core.json.encodeToJsonElement(input)
    val navigator = LocalNavigator.current
    val values = remember(name, encoded) { Core.decode<Value>(LastPage.slice(name, encoded, navigator::isIncognito)) }
    return rememberPageValue("slice:$name:${key ?: encoded}", values) as Value?
}

@PublishedApi
@Composable
internal fun rememberPageValue(key: String, values: Flow<Any>): Any? {
    val holder = viewModel<SliceHolder>(key = key, factory = viewModelFactory { initializer { SliceHolder() } })
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(holder, values, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { values.collect { holder.value = it } }
    }
    return holder.value
}

/** Calls the core for its side effect. A failure shows as a toast, as the user asked for it. */
inline fun <reified Input> act(method: String, input: Input) = Core.launch(method, input) { error -> Effects.report(error) }

@PublishedApi
internal fun JsonElement?.isMissing() = this == null || this is kotlinx.serialization.json.JsonNull
