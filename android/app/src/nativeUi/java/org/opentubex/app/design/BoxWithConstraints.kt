package org.opentubex.app.design

import androidx.compose.foundation.layout.BoxWithConstraintsScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.foundation.layout.BoxWithConstraints as ComposeBoxWithConstraints

/**
 * Use this instead of Compose's own, which can keep the sizes in dp of the last
 * density when only that changes, such as with Android's display size: its scope
 * then equals the last one, so that the content is not composed again.
 */
@Composable
internal fun BoxWithConstraints(
    modifier: Modifier = Modifier, contentAlignment: Alignment = Alignment.TopStart, propagateMinConstraints: Boolean = false, content: @Composable BoxWithConstraintsScope.() -> Unit,
) = ComposeBoxWithConstraints(modifier, contentAlignment, propagateMinConstraints) { SizedScope(this, constraints, LocalDensity.current).content() }

private data class SizedScope(private val box: BoxWithConstraintsScope, override val constraints: Constraints, private val density: Density) : BoxWithConstraintsScope by box {
    override val minWidth get() = with(density) { constraints.minWidth.toDp() }
    override val maxWidth get() = if (constraints.hasBoundedWidth) with(density) { constraints.maxWidth.toDp() } else Dp.Infinity
    override val minHeight get() = with(density) { constraints.minHeight.toDp() }
    override val maxHeight get() = if (constraints.hasBoundedHeight) with(density) { constraints.maxHeight.toDp() } else Dp.Infinity
}
