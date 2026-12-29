# Compose relies on R8's optimizations for its speed. These libraries look up
# classes, constructors and enum values by name, so R8 may only remove what is unused.
-keep,allowshrinking class com.fasterxml.jackson.** { *; }
-keep,allowshrinking class org.apache.commons.** { *; }
