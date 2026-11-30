# WorkManager crea su base de datos (Room) por reflexión: WorkDatabase_Impl
# necesita su constructor vacío. Sin estas reglas, R8 lo elimina en el build
# de release y la app se cierra al abrir (NoSuchMethodException).
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.** { *; }
-keep class * extends androidx.work.ListenableWorker {
    <init>(android.content.Context, androidx.work.WorkerParameters);
}
