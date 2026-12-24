/**
 * Descrição do aparelho a partir do User-Agent do navegador (RN-81), por exemplo "Safari no iPhone".
 * É só para o usuário reconhecer as próprias sessões: não serve para identificar ninguém.
 */
export function describeDevice(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  const system = systemOf(ua);
  const browser = browserOf(ua);
  if (!system && !browser) return 'Aparelho desconhecido';
  if (!system) return browser!;
  return `${browser ?? 'Navegador'} no ${system}`;
}

function systemOf(ua: string): string | null {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Macintosh|Mac OS X/.test(ua)) return 'Mac';
  if (/CrOS/.test(ua)) return 'Chromebook';
  if (/Linux/.test(ua)) return 'Linux';
  return null;
}

function browserOf(ua: string): string | null {
  if (/Edg(A|iOS)?\//.test(ua)) return 'Edge';
  if (/OPR\/|Opera/.test(ua)) return 'Opera';
  if (/SamsungBrowser\//.test(ua)) return 'Samsung Internet';
  if (/Firefox\/|FxiOS\//.test(ua)) return 'Firefox';
  if (/Chrome\/|CriOS\//.test(ua)) return 'Chrome';
  if (/Version\/[\d.]+.*Safari\//.test(ua)) return 'Safari';
  // App instalado na tela de início do iPhone (PWA): o WebKit sem a marca do Safari.
  if (/(iPhone|iPad).*AppleWebKit/.test(ua)) return 'App';
  return null;
}
