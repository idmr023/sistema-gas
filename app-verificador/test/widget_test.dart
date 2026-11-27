import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:verificador_pagos/main.dart';

void main() {
  testWidgets('muestra los pasos de configuración', (tester) async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      const MethodChannel('pe.sistemagas/verificador'),
      (call) async => call.method == 'estado'
          ? <String, dynamic>{'permiso': false, 'tokenConfigurado': false, 'apps': ['Yape']}
          : null,
    );

    await tester.pumpWidget(const VerificadorApp());
    await tester.pump();

    expect(find.text('🟡 Falta configurar'), findsOneWidget);
    expect(find.textContaining('Permitir leer notificaciones'), findsOneWidget);
  });
}
