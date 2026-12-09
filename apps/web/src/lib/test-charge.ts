import type { PaymentDiagnostics, PurchaseView, TraceView } from '../api';

/**
 * Diagnóstico de la prueba de $1 (ADR 0015): con lo que se sabe después de «Ya pagué y no pasa nada»
 * (y de pedirle a Prende que pregunte a Pey), dice la causa más probable y qué hacer. Pura: se prueba sola.
 */
export interface Diagnosis {
  tone: 'ok' | 'bad' | 'wait';
  title: string;
  detail: string;
}

export function diagnose(input: {
  purchase: PurchaseView;
  trace: TraceView | null;
  rejected: PaymentDiagnostics['rejected'];
  /** Cuándo se generó el cobro (los rechazos anteriores no cuentan). */
  since: string;
  webhookUrl: string;
}): Diagnosis {
  const { purchase, trace } = input;
  const titles = trace?.lines.map((l) => l.title) ?? [];
  const byWebhook = titles.includes('Llegó el aviso del banco');
  const byReconcile = titles.some((t) => t.startsWith('Conciliación'));
  const rejectedSince = input.rejected.filter((r) => r.at >= input.since);

  if (purchase.status === 'PAID' && byWebhook) {
    return {
      tone: 'ok',
      title: 'Todo funciona',
      detail:
        'El banco avisó a Prende por el webhook, el pago se confirmó con Pey y se cumplió una sola vez.',
    };
  }
  if (purchase.status === 'PAID' && byReconcile) {
    return rejectedSince.length > 0
      ? {
          tone: 'bad',
          title: 'El aviso llegó, pero con firma inválida',
          detail: rejectedSince.some((r) => r.reason.includes('ventana de tiempo'))
            ? 'Pey sí avisó, pero la hora del aviso no cuadra con el reloj del servidor: sincroniza el reloj (NTP). Prende cobró bien gracias a la conciliación.'
            : 'Pey sí avisó, pero PEY_WEBHOOK_SECRET no coincide con el secreto del webhook en portal.pey.mx. Cópialo otra vez y redespliega con --sync-env. Prende cobró bien gracias a la conciliación.',
        }
      : {
          tone: 'bad',
          title: 'Pey recibió tu pago, pero su aviso no llegó',
          detail: `Prende lo aplicó preguntándole a Pey (conciliación), pero el webhook nunca llegó. En portal.pey.mx → Webhooks la URL debe ser exactamente ${input.webhookUrl} y el evento de CoDi debe estar activado.`,
        };
  }
  if (purchase.status === 'UNDERPAID') {
    return {
      tone: 'bad',
      title: 'Llegó menos dinero',
      detail:
        'El aviso llegó y se verificó, pero por un monto menor: no se encendió nada. Revisa el monto en tu app.',
    };
  }
  if (rejectedSince.length > 0) {
    return {
      tone: 'bad',
      title: 'Llegaron avisos con firma inválida',
      detail:
        'Pey está avisando, pero Prende no puede verificar la firma: PEY_WEBHOOK_SECRET no coincide (o el reloj del servidor está desfasado).',
    };
  }
  return {
    tone: 'wait',
    title: 'Pey todavía no ve el pago',
    detail:
      purchase.channel === 'CODI_PUSH'
        ? 'Revisa que hayas aceptado la solicitud de cobro en la app de tu banco. CoDi puede tardar unos segundos.'
        : 'Revisa que el pago se haya completado en la app de tu banco. CoDi puede tardar unos segundos.',
  };
}
