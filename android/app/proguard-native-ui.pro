# Compose relies on R8's optimizations for its speed. These libraries look up
# classes, constructors and enum values by name, so R8 may only remove what is unused.
-keep,allowshrinking class com.fasterxml.jackson.** { *; }
-keep,allowshrinking class org.apache.commons.** { *; }
# The shared code compares the names of errors, and the app shows them.
-keep,allowshrinking,allowoptimization class org.opentubex.app.** extends java.lang.Throwable
