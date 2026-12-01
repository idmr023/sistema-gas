# Celular verificador de pagos

App Android que confirma que los pagos por **Yape, Plin y transferencia** llegaron de verdad.
Lee las notificaciones de las apps del banco en un celular del negocio y las reenvía al sistema.

## Cómo funciona

1. El cajero registra una venta pagada con Yape, Plin o transferencia. El pago queda **por verificar** y la venta sigue con saldo pendiente.
2. Al celular del negocio le llega la notificación de la app (Yape, Interbank, BBVA o Scotiabank). La app la manda a `POST /api/notificador`.
3. El sistema busca un pago por verificar con **el mismo monto**, declarado hasta 3 h antes o después del aviso. Si lo encuentra, lo confirma y la venta pasa a **PAGADO**.
4. Si el aviso llega antes que el registro del cajero, queda como **dinero recibido sin venta**. Se aplica solo cuando el cajero registra la venta.
5. Si a los 15 min (configurable) no llegó el aviso, el sistema **alerta al dueño**. También alerta si el celular deja de reportarse por más de 35 min.
6. **Código de seguridad de Yape.** El cajero puede anotar los 3 dígitos que muestra el Yape del cliente. Si el aviso del banco trae otro código, ese aviso no confirma el pago: es otra operación o una captura que no corresponde. Con el mismo código, ese pago tiene prioridad sobre otros del mismo monto.
7. **Leer foto.** En el cobro, el botón 📷 lee la foto del comprobante con Claude y llena monto, código y N° de operación. La foto no confirma nada: solo ahorra tipeo. Requiere `ANTHROPIC_API_KEY` en el servidor.
8. **Resumen diario.** A la hora configurada (21:00 por defecto) llega el cuadre del día: pagos que cuadran, declarados sin aviso del banco y dinero que llegó sin venta.

Una captura de pantalla falsa no sirve de nada: la confirmación solo sale de la cuenta del dueño. La app filtra por el nombre de paquete de cada app del banco, y otra app no puede publicar notificaciones con ese paquete.

Las notificaciones de **otras apps no se envían**. El "modo diagnóstico" solo las muestra en la pantalla del celular.

## Instalación

### 1. En el sistema web

Configuración → **📱 Celular verificador** → **Generar token del celular**. Copia la dirección y el token. El token se muestra una sola vez. Para generarlo hace falta el permiso "Confirmar pagos sin aviso del banco", que tienen ADMIN y DESARROLLADOR.

### 2. Compilar e instalar la app

```bash
cd app-verificador
flutter build apk --release
# APK: build/app/outputs/flutter-apk/app-release.apk
```

Pasa el APK al celular e instálalo. Android pedirá permitir "instalar apps de origen desconocido".

### 3. En el celular

1. Abre **Verificador de pagos** y toca **Abrir ajustes**. Activa el acceso a notificaciones.
2. Toca **Permitir** para que Android no duerma la app.
3. Pega la dirección y el token. Toca **Guardar** y debería salir "Conectado con el sistema".
4. En Configuración del sistema el estado debe pasar a 🟢 Conectado.

Recomendaciones para el celular:

- Que esté siempre cargando y con internet (wifi y datos).
- Inicia sesión en Yape y en la app del banco, con sus **notificaciones activadas**.
- En Xiaomi, Huawei, Oppo y similares, activa también el **inicio automático** de la app y quita las restricciones de batería en los ajustes del fabricante.
- Usa una cuenta **solo del negocio**. Si llegan pagos personales a esa cuenta, se mezclan con las ventas.

## Ajustar formatos

Los bancos cambian el texto de sus notificaciones sin avisar. En el sistema, Configuración → **Últimos avisos recibidos** muestra el texto exacto de cada aviso y cómo se interpretó:

- **Ignorado**: el texto no parece un pago recibido. Revisa las expresiones en [`lib/parser-avisos.ts`](../lib/parser-avisos.ts).
- **App no reconocida**: el nombre de paquete no está en la lista. Actívalo en el modo diagnóstico de la app para ver el paquete real. Después agrégalo en `PAQUETES` de `lib/parser-avisos.ts` y en `Almacen.PAQUETES` (`android/app/src/main/kotlin/.../Almacen.kt`), y recompila la app.

Si se pierde el celular o se filtra el token, genera uno nuevo en Configuración: el anterior deja de funcionar al instante.
