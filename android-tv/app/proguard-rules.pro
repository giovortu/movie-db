# Keep kotlinx.serialization generated serializers
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.SerializationKt
-keep,includedescriptorclasses class com.cinemanas.tv.data.**$$serializer { *; }
-keepclassmembers class com.cinemanas.tv.data.** {
    *** Companion;
}
-keepclasseswithmembers class com.cinemanas.tv.data.** {
    kotlinx.serialization.KSerializer serializer(...);
}
