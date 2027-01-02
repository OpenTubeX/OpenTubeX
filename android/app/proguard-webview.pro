# Only the Compose interface needs R8's optimizations, see proguard-native-ui.pro.
-dontoptimize
-keep class org.opentubex.app.** { *; }
