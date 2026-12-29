package org.opentubex.app.shell.keys

import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.semantics

/** Lies over the end of the page. */
internal val CoversPage = SemanticsPropertyKey<Unit>("CoversPage")

/**
 * Leads the up key from what lies over the end of the page, such as the navigation at the bottom, to what shows right
 * above it. On its own, Compose skips the page, as its list goes on behind that.
 */
internal fun Modifier.entersPageAbove(): Modifier =
    semantics { this[CoversPage] = Unit }.onPreviewKeyEvent { event ->
        if (event.type != KeyEventType.KeyDown || event.key != Key.DirectionUp) return@onPreviewKeyEvent false
        val nodes = ShownControls.merged()
        val pageEnd = nodes.filter { CoversPage in it.config && !it.boundsInRoot.isEmpty }.minOfOrNull { it.boundsInRoot.top } ?: return@onPreviewKeyEvent false
        val controls = nodes.filter { SemanticsActions.RequestFocus in it.config }
        val from = controls.find { it.config.getOrNull(SemanticsProperties.Focused) == true } ?: return@onPreviewKeyEvent false
        val start = from.boundsInRoot
        val around = from.ancestors().mapTo(HashSet(), SemanticsNode::id)
        val target = controls
            .filter { node -> node.id !in around && node.ancestors().none { SemanticsActions.RequestFocus in it.config && it.id !in around } }
            .mapNotNull { node ->
                val place = node.boundsInRoot
                // Only what shows of the page counts.
                val shown = if (node.ancestors().any { CoversPage in it.config }) place else place.copy(bottom = minOf(place.bottom, pageEnd))
                if (shown.isEmpty || shown.top >= start.top) null else node to distance(start, shown)
            }
            .minByOrNull { (_, distance) -> distance }
        target?.first?.config?.getOrNull(SemanticsActions.RequestFocus)?.action?.invoke() == true
    }

/** How far something above is, where the distance to the side counts less, as in Compose's own search. */
private fun distance(from: Rect, to: Rect): Float {
    val up = (from.top - to.bottom).coerceAtLeast(0f)
    val aside = from.center.x - to.center.x
    return 13 * up * up + aside * aside
}

internal fun SemanticsNode.ancestors(): Sequence<SemanticsNode> = generateSequence(parent) { it.parent }
