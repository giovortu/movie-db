# CinemaNAS for Google TV (`android-tv`)

Applicazione nativa **Google TV / Android TV** (Kotlin + Jetpack Compose for TV + Media3 ExoPlayer) collegata al backend CinemaNAS.

## Funzionalità principali

- **Home TV & Caroselli D-pad**: Banner dinamico con fanart, **Continua a guardare** (sincronizzato con `/api/progress`), **Aggiunti di recente**, **Film più votati**, **Serie TV** e generi principali.
- **Catalogo Film & Serie TV + Ricerca**: Griglie navigabili da telecomando con filtri per genere e ordinamento.
- **Scelta Player in Impostazioni**:
  - **VLC Media Player** (`org.videolan.vlc`, incluso lancio diretto delle playlist `.m3u` per intere serie/stagioni)
  - **Nova Video Player** (`org.courville.nova`)
  - **ExoPlayer integrato** (con streaming HTTP Range, sottotitoli `.srt`/`.vtt` e salvataggio automatico dell'avanzamento)
  - **Chiedi ogni volta** (selettore app Android)
- **Configurazione Server & Gestione NAS**: URL server predefinito `http://192.168.0.227:3005`, modificabile e testabile dalla pagina **Impostazioni**, con pulsanti **Aggiorna NAS** e **Fix Series**.

## Build APK Debug

```bash
JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 \
ANDROID_HOME=/data/Bin/android-sdk \
./gradlew -p android-tv testDebugUnitTest assembleDebug
```

L'APK generato si trova in:
`android-tv/app/build/outputs/apk/debug/app-debug.apk`

## Installazione su Google TV via Wi-Fi (`adb`)

1. Abilita **Opzioni sviluppatore → Debug USB / Debug wireless** sulla Google TV.
2. Connettiti e installa l'APK:
```bash
adb connect <IP_GOOGLE_TV>:5555
adb install -r android-tv/app/build/outputs/apk/debug/app-debug.apk
```
