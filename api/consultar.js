module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, tipo: 'erro', mensagem: 'Método não permitido.' });
  }

  const { url } = req.body || {};
  if (!url) {
    return res.status(400).json({ ok: false, tipo: 'erro', mensagem: 'Informe o link do portal.' });
  }

  try {
    const getRes = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9'
      },
      redirect: 'follow'
    });

    const html = await getRes.text();

    // Lista todos os formulários e seus inputs/botões
    const forms = html.match(/<form[\s\S]*?<\/form>/gi) || [];
    const resumoForms = forms.map((f, idx) => {
      const idM = f.match(/<form[^>]*\bid=["']([^"']+)["']/i);
      const actionM = f.match(/<form[^>]*\baction=["']([^"']+)["']/i);
      const inputs = (f.match(/<(?:input|button|textarea|select)[^>]*>/gi) || [])
        .map(tag => tag.replace(/\s+/g, ' ').trim())
        .filter(tag => !/javax\.faces\.ViewState/i.test(tag));

      return {
        indice: idx,
        id: idM ? idM[1] : null,
        action: actionM ? actionM[1] : null,
        qtdInputs: inputs.length,
        inputs
      };
    });

    // Descobre exatamente o que disparou o detector de CAPTCHA
    const trechosCaptcha = [];
    const regexCap = /.{0,80}(?:g-recaptcha|h-captcha|recaptcha|captcha).{0,80}/gi;
    let m;
    while ((m = regexCap.exec(html)) !== null && trechosCaptcha.length < 5) {
      trechosCaptcha.push(m[0].replace(/\s+/g, ' ').trim());
    }

    return res.status(200).json({
      ok: true,
      tipo: 'info',
      mensagem: `Mapeamento concluído: ${resumoForms.length} formulário(s) encontrado(s). Abra o diagnóstico abaixo e cole aqui.`,
      debug: {
        statusHttp: getRes.status,
        urlFinal: getRes.url,
        trechosCaptcha,
        formularios: resumoForms
      }
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      tipo: 'erro',
      mensagem: 'Erro ao mapear a página.',
      debug: { erro: err.message }
    });
  }
};
