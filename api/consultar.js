module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, tipo: 'erro', mensagem: 'Método não permitido.' });
  }

  const { url, protocolo, chave } = req.body || {};

  if (!url || !protocolo || !chave) {
    return res.status(400).json({
      ok: false,
      tipo: 'erro',
      mensagem: 'Informe o link do portal, o número de protocolo e a chave aleatória.'
    });
  }

  const headersBase = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7'
  };

  try {
    const getRes = await fetch(url, { method: 'GET', headers: headersBase, redirect: 'follow' });
    const htmlInicial = await getRes.text();

    // 1. Detecta Cloudflare Turnstile, reCAPTCHA ou hCaptcha
    const temTurnstile = /turnstile\.render|cloudflare-recaptcha|challenges\.cloudflare\.com/i.test(htmlInicial);
    const temRecaptcha = /g-recaptcha|recaptcha\/api|h-captcha/i.test(htmlInicial);

    if (temTurnstile || temRecaptcha) {
      return res.status(200).json({
        ok: true,
        tipo: 'hibrido',
        protecao: temTurnstile ?
