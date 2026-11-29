# Savia Runner Consola para macOS

Savia Runner Consola conecta un Mac a Savia para procesar trabajos desde Terminal. Incluye Node y las herramientas de documentos del runner. Puede coexistir con Savia Conector y compartir la cola de la cuenta usando su propio emparejamiento.

## Instalar

Descarga el `.pkg` y `SHA256SUMS.txt` desde la publicación **Savia Runner Consola** en [GitHub Releases](https://github.com/hefesoftsas/savia-licitaciones/releases). Elige `mac-arm64` para Apple Silicon y `mac-x64` para Intel. Puedes consultar la arquitectura con `uname -m`. Los instaladores se prueban en macOS 15.

En la carpeta de descarga, verifica el instalador y ejecútalo desde Terminal. Este ejemplo usa la versión 0.1.0 para Apple Silicon.

```sh
paquete=Savia-Runner-Consola-0.1.0-mac-arm64.pkg
grep -F "  $paquete" SHA256SUMS.txt | shasum -a 256 -c - &&
  sudo installer -pkg "$paquete" -target / &&
  savia-runner doctor
```

El `.pkg` inicial se distribuye sin firma Developer ID ni notarización. El comando queda en `/usr/local/bin/savia-runner` y su runtime en `/usr/local/lib/savia-runner`.

## Emparejar y ejecutar

Genera un código de conexión en Savia web. Usa la dirección web de tu instancia, pega el código cuando la consola lo pida y ejecuta los comandos como tu usuario de macOS.

```sh
savia-runner pair --server https://tu-instancia-de-savia --name 'Mi Mac (consola)'
savia-runner heartbeat
savia-runner run
```

`run` consulta la cola continuamente. Pulsa `Ctrl+C` para terminar. `run-once` procesa hasta un trabajo. Para iniciar automáticamente al entrar en tu sesión de macOS y mantenerlo activo al cerrar Terminal, detén la ejecución manual y usa estos comandos.

```sh
savia-runner service-install
savia-runner service-remove
```

`service-remove` detiene el servicio y retira su inicio automático. El servicio requiere una sesión de macOS iniciada y escribe sus registros en `~/Library/Logs/Savia Runner/`. Savia Conector sigue a cargo de importar los ZIP de SECOP II, que pueden pedir una verificación humana.

## Actualizar o retirar

Para actualizar, detén la ejecución manual o el servicio, instala el nuevo `.pkg` y vuelve a iniciar el runner. El emparejamiento y resultados pendientes se guardan en `~/Library/Application Support/Savia Runner/` y se conservan al actualizar.

Para retirar el programa, detén la ejecución y retira el servicio si lo activaste. Luego elimina el comando y el runtime instalados.

```sh
sudo rm -f /usr/local/bin/savia-runner
sudo rm -R /usr/local/lib/savia-runner
```

La configuración del usuario se conserva para volver a instalar o recuperar resultados pendientes.
