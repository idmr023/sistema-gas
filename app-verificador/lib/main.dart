import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// Celular verificador de pagos.
///
/// La lectura de notificaciones y el envío al sistema corren en código
/// nativo (Android) y siguen funcionando con la app cerrada. Esta pantalla
/// solo configura y muestra el estado.
void main() => runApp(const VerificadorApp());

const _canal = MethodChannel('pe.sistemagas/verificador');

class VerificadorApp extends StatelessWidget {
  const VerificadorApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Verificador de pagos',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorSchemeSeed: const Color(0xFF7C3AED), useMaterial3: true),
      home: const PantallaPrincipal(),
    );
  }
}

class PantallaPrincipal extends StatefulWidget {
  const PantallaPrincipal({super.key});

  @override
  State<PantallaPrincipal> createState() => _PantallaPrincipalState();
}

class _PantallaPrincipalState extends State<PantallaPrincipal> with WidgetsBindingObserver {
  Map<String, dynamic> _estado = {};
  Timer? _timer;
  final _url = TextEditingController();
  final _token = TextEditingController();
  bool _probando = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refrescar(cargarCampos: true);
    _timer = Timer.periodic(const Duration(seconds: 3), (_) => _refrescar());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    _url.dispose();
    _token.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refrescar();
  }

  Future<void> _refrescar({bool cargarCampos = false}) async {
    final r = await _canal.invokeMapMethod<String, dynamic>('estado');
    if (!mounted || r == null) return;
    setState(() {
      _estado = r;
      if (cargarCampos) _url.text = (r['url'] as String?) ?? '';
    });
  }

  void _aviso(String texto) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(texto)));
  }

  Future<void> _guardar() async {
    final url = _url.text.trim();
    if (!url.startsWith('http')) {
      _aviso('La dirección debe empezar con https://');
      return;
    }
    await _canal.invokeMethod('guardar', {'url': url, 'token': _token.text.trim()});
    _token.clear();
    FocusManager.instance.primaryFocus?.unfocus();
    await _probar();
  }

  Future<void> _probar() async {
    setState(() => _probando = true);
    final r = await _canal.invokeMapMethod<String, dynamic>('probar');
    if (!mounted) return;
    setState(() => _probando = false);
    _aviso(r?['ok'] == true ? '✅ ${r?['mensaje']}' : '⚠️ ${r?['mensaje'] ?? 'Error'}');
    _refrescar();
  }

  @override
  Widget build(BuildContext context) {
    final permiso = _estado['permiso'] == true;
    final bateriaOk = _estado['bateriaOk'] == true;
    final tokenOk = _estado['tokenConfigurado'] == true;
    final pendientes = (_estado['pendientes'] as int?) ?? 0;
    final ultimo = (_estado['ultimoContacto'] as int?) ?? 0;
    final error = _estado['ultimoError'] as String?;
    final historial = ((_estado['historial'] as List?) ?? []).cast<Map>();
    final diagnostico = _estado['diagnostico'] == true;
    final diagLista = ((_estado['diagnosticoLista'] as List?) ?? []).cast<Map>();
    final apps = ((_estado['apps'] as List?) ?? []).join(', ');
    final listo = permiso && tokenOk && ultimo > 0;

    return Scaffold(
      appBar: AppBar(title: const Text('Verificador de pagos')),
      body: RefreshIndicator(
        onRefresh: _refrescar,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            _Tarjeta(
              color: listo ? Colors.green.shade50 : Colors.amber.shade50,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(listo ? '🟢 Funcionando' : '🟡 Falta configurar',
                    style: Theme.of(context).textTheme.titleLarge),
                const SizedBox(height: 4),
                Text('Reenvía al sistema los pagos recibidos en: $apps.'),
                if (ultimo > 0) Text('Último contacto: ${_hora(ultimo)}'),
                if (pendientes > 0) Text('⏳ $pendientes aviso(s) esperando conexión'),
                if (error != null)
                  Text('⚠️ $error', style: TextStyle(color: Colors.red.shade700)),
              ]),
            ),
            _Paso(
              hecho: permiso,
              titulo: '1. Permitir leer notificaciones',
              detalle: 'Activa "Verificador de pagos" en la lista de acceso a notificaciones.',
              boton: 'Abrir ajustes',
              onPressed: () => _canal.invokeMethod('abrirPermiso'),
            ),
            _Paso(
              hecho: bateriaOk,
              titulo: '2. No dormir la app',
              detalle: 'Evita que Android la detenga para ahorrar batería.',
              boton: 'Permitir',
              onPressed: () => _canal.invokeMethod('abrirBateria'),
            ),
            _Tarjeta(
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Text('3. Conectar con el sistema ${tokenOk ? '✅' : ''}',
                    style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 4),
                const Text('Copia la dirección y el token desde Configuración → Celular verificador.'),
                const SizedBox(height: 8),
                TextField(
                  controller: _url,
                  keyboardType: TextInputType.url,
                  decoration: const InputDecoration(
                    labelText: 'Dirección',
                    hintText: 'https://…/api/notificador',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _token,
                  obscureText: true,
                  decoration: InputDecoration(
                    labelText: tokenOk ? 'Token (déjalo vacío para mantener el actual)' : 'Token',
                    border: const OutlineInputBorder(),
                  ),
                ),
                if (_url.text.startsWith('http://'))
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text('⚠️ Sin https el token viaja sin cifrar. Úsalo solo en la red del local.',
                        style: TextStyle(color: Colors.orange.shade800)),
                  ),
                const SizedBox(height: 8),
                Row(children: [
                  Expanded(child: FilledButton(onPressed: _guardar, child: const Text('Guardar'))),
                  const SizedBox(width: 8),
                  OutlinedButton(
                    onPressed: _probando ? null : _probar,
                    child: Text(_probando ? 'Probando…' : 'Probar'),
                  ),
                ]),
              ]),
            ),
            const SizedBox(height: 8),
            Text('Últimos avisos', style: Theme.of(context).textTheme.titleMedium),
            if (historial.isEmpty)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 8),
                child: Text('Aún no se recibió ningún pago en este celular.'),
              ),
            for (final h in historial)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text('${h['app']} · ${_hora((h['hora'] as int?) ?? 0)}'),
                subtitle: Text('${h['texto']}', maxLines: 2, overflow: TextOverflow.ellipsis),
                trailing: _Chip(h['estado']?.toString() ?? ''),
              ),
            const Divider(height: 32),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Modo diagnóstico'),
              subtitle: const Text(
                  'Muestra aquí (sin enviar nada) las notificaciones de otras apps, para identificar el nombre de la app de un banco.'),
              value: diagnostico,
              onChanged: (v) async {
                await _canal.invokeMethod('diagnostico', {'activo': v});
                _refrescar();
              },
            ),
            if (diagnostico)
              for (final d in diagLista)
                ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  title: SelectableText('${d['paquete']}'),
                  subtitle: Text('${d['texto']}', maxLines: 2, overflow: TextOverflow.ellipsis),
                ),
          ],
        ),
      ),
    );
  }

  String _hora(int ms) {
    if (ms <= 0) return '—';
    final d = DateTime.fromMillisecondsSinceEpoch(ms);
    String dos(int n) => n.toString().padLeft(2, '0');
    return '${dos(d.day)}/${dos(d.month)} ${dos(d.hour)}:${dos(d.minute)}';
  }
}

class _Tarjeta extends StatelessWidget {
  const _Tarjeta({required this.child, this.color});
  final Widget child;
  final Color? color;

  @override
  Widget build(BuildContext context) => Card(
        color: color,
        margin: const EdgeInsets.only(bottom: 12),
        child: Padding(padding: const EdgeInsets.all(16), child: child),
      );
}

class _Paso extends StatelessWidget {
  const _Paso({
    required this.hecho,
    required this.titulo,
    required this.detalle,
    required this.boton,
    required this.onPressed,
  });
  final bool hecho;
  final String titulo;
  final String detalle;
  final String boton;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) => _Tarjeta(
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('$titulo ${hecho ? '✅' : ''}', style: Theme.of(context).textTheme.titleMedium),
              Text(detalle),
            ]),
          ),
          if (!hecho) FilledButton.tonal(onPressed: onPressed, child: Text(boton)),
        ]),
      );
}

class _Chip extends StatelessWidget {
  const _Chip(this.estado);
  final String estado;

  static const _textos = {
    'PENDIENTE': '⏳ En cola',
    'CONCILIADO': '✅ Verificó venta',
    'SIN_VENTA': '💰 Sin venta',
    'DUPLICADO': 'Repetido',
    'IGNORADO': 'Ignorado',
    'NO_RECONOCIDO': 'No reconocido',
  };

  @override
  Widget build(BuildContext context) =>
      Text(_textos[estado] ?? estado, style: Theme.of(context).textTheme.labelSmall);
}
