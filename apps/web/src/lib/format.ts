import type { Kind, PurchaseView } from '../api';

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const time = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit' });

export const formatMoney = (pesos: number): string => money.format(pesos);
export const formatTime = (iso: string): string => time.format(new Date(iso));

/** 125 → «02:05»; con horas: «1:02:05». */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** «2 minutos y 5 segundos»: para lectores de pantalla y voz (no «02:05»). */
export function spokenDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const min = Math.floor(s / 60);
  const sec = s % 60;
  const parts: string[] = [];
  if (min > 0) parts.push(`${min} ${min === 1 ? 'minuto' : 'minutos'}`);
  if (sec > 0 || min === 0) parts.push(`${sec} ${sec === 1 ? 'segundo' : 'segundos'}`);
  return parts.join(' y ');
}

/** Valor de texto de un FormData (los File se ignoran). */
export function formText(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === 'string' ? value.trim() : '';
}

/** Solo los dígitos de un celular mexicano (quita +52 / 521). */
export function phoneDigits(input: string): string {
  let d = input.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('52')) d = d.slice(2);
  if (d.length === 13 && d.startsWith('521')) d = d.slice(3);
  return d;
}

/** Cómo se nombra cada tipo de máquina en pantalla. */
export const KIND: Record<Kind, { emoji: string; noun: string; doing: string; done: string }> = {
  print: { emoji: '🖨️', noun: 'Impresora', doing: 'Imprimiendo', done: 'Recoge tus hojas en la bandeja.' },
  photo: {
    emoji: '📸',
    noun: 'Cabina de retratos',
    doing: 'Sonríe, la cabina está disparando',
    done: 'Tus fotos salen por la ranura.',
  },
  time: { emoji: '⏱️', noun: 'Tiempo de uso', doing: 'Encendida', done: 'Tu tiempo terminó.' },
  locker: {
    emoji: '🔓',
    noun: 'Casillero',
    doing: 'Abriendo el casillero',
    done: 'El casillero está abierto. Toma tu pedido y cierra la puerta.',
  },
  session: { emoji: '🎟️', noun: 'Acceso', doing: 'Pase activo', done: 'Usaste todas tus entradas.' },
};

/** Cómo se cuenta lo que compra cada tipo (para el editor de máquinas). */
export const UNIT_PLURAL: Record<Kind, string> = {
  print: 'hojas',
  photo: 'fotos',
  time: 'minutos',
  locker: 'aperturas',
  session: 'entradas',
};

/** Frase única del estado de una compra: se muestra en pantalla y se puede leer en voz alta. */
export function purchaseSentence(p: PurchaseView): string {
  const a = p.activation;
  const k = KIND[p.station.kind];
  if (p.status === 'UNDERPAID') {
    return 'El pago llegó incompleto, así que la máquina no se encendió. Muestra este recibo al encargado.';
  }
  if (p.status === 'AWAITING_PAYMENT') {
    if (p.expired) return 'Este cobro venció. No se te cobró nada; puedes generar uno nuevo.';
    return p.channel === 'CODI_PUSH'
      ? `Te enviamos un cobro de ${p.amountText} a tu app del banco (${p.phoneMasked ?? 'tu celular'}). Acéptalo y la máquina se enciende sola.`
      : `Escanea el código con la app de tu banco y paga ${p.amountText}. La máquina se enciende sola.`;
  }
  if (!a) return 'Pago confirmado. Preparando la máquina…';
  switch (a.status) {
    case 'QUEUED':
      return `Pago confirmado. Avisando a la máquina para ${a.grantText}…`;
    case 'RUNNING':
      if (a.kind === 'session') {
        return `Tu código de acceso es ${(a.accessCode ?? '').split('').join(' ')}. Te quedan ${a.remaining ?? 0} entradas.`;
      }
      if (a.kind === 'time' && a.remainingSeconds !== null) {
        return `Encendida. Te quedan ${spokenDuration(a.remainingSeconds)}.`;
      }
      return `${k.doing}: ${a.grantText}.`;
    case 'DONE':
      return `¡Listo! ${k.done}`;
    case 'FAILED':
      if (a.resolution)
        return `La máquina no pudo completar tu compra y el encargado ya lo atendió: ${a.resolution.note}.`;
      return `La máquina no pudo completar tu compra${a.detail ? ` (${a.detail})` : ''}. Muestra este recibo al encargado: tu pago está registrado.`;
  }
}
