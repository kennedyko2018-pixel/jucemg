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
    // 1. GET inicial para abrir sessão e ler ViewState + nomes reais dos campos
    const getRes = await fetch(url, { method: 'GET', headers: headersBase, redirect: 'follow' });
    const htmlInicial = await getRes.text();

    const setCookies = typeof getRes.headers.getSetCookie === 'function'
      ? getRes.headers.getSetCookie()
      : (getRes.headers.get('set-cookie') ? [getRes.headers.get('set-cookie')] : []);

    const cookieHeader = setCookies.map(c => c.split(';')[0]).join('; ');

    // Verifica se há CAPTCHA na página
    const temCaptcha = /g-recaptcha|h-captcha|recaptcha\/api|captcha/i.test(htmlInicial);

    // Extrai ViewState do JSF
    const viewStateMatch = htmlInicial.match(/name=["']javax\.faces\.ViewState["'][^>]*value=["']([^"']+)["']/i)
      || htmlInicial.match(/value=["']([^"']+)["'][^>]*name=["']javax\.faces\.ViewState["']/i);
    const viewState = viewStateMatch ? viewStateMatch[1] : '';

    // Localiza o formulário principal
    const forms = htmlInicial.match(/<form[\s\S]*?<\/form>/gi) || [];
    const formAlvo = forms.find(f => /protocolo|chave|viaUnica|validacao/i.test(f)) || forms[0] || '';

    const formNameMatch = formAlvo.match(/<form[^>]*\b(?:name|id)=["']([^"']+)["']/i);
    const formName = formNameMatch ? formNameMatch[1] : '';

    const actionMatch = formAlvo.match(/<form[^>]*\baction=["']([^"']+)["']/i);
    const postUrl = actionMatch ? new URL(actionMatch[1], getRes.url).toString() : getRes.url;

    // Extrai todos os inputs do formulário
    const inputTags = formAlvo.match(/<(?:input|button)[^>]*>/gi) || [];
    const camposTexto = [];
    const camposOcultos = {};
    let campoProtocolo = '';
    let campoChave = '';
    let botaoSubmit = { name: '', value: '' };

    for (const tag of inputTags) {
      const nameM = tag.match(/\bname=["']([^"']+)["']/i);
      const idM = tag.match(/\bid=["']([^"']+)["']/i);
      const typeM = tag.match(/\btype=["']([^"']+)["']/i);
      const valM = tag.match(/\bvalue=["']([^"']*)["']/i);

      const name = nameM ? nameM[1] : (idM ? idM[1] : '');
      const type = typeM ? typeM[1].toLowerCase() : (tag.toLowerCase().startsWith('<button') ? 'submit' : 'text');
      const value = valM ? valM[1] : '';

      if (!name) continue;

      if (type === 'hidden') {
        camposOcultos[name] = value;
      } else if (type === 'submit' || (tag.toLowerCase().startsWith('<button') && type !== 'reset')) {
        if (!botaoSubmit.name || /pesquis|busc|valid|consult|baix|confirm/i.test(name + ' ' + value)) {
          botaoSubmit = { name, value: value || 'Pesquisar' };
        }
      } else if (type === 'text' || type === 'search' || type === 'number') {
        camposTexto.push(name);
        if (/protocol/i.test(name)) campoProtocolo = name;
        if (/chave|codigo|aleator|hash|token/i.test(name)) campoChave = name;
      }
    }

    // Fallback: usa os 2 primeiros campos de texto visíveis na ordem
    if (!campoProtocolo && camposTexto[0]) campoProtocolo = camposTexto[0];
    if (!campoChave && camposTexto[1]) campoChave = camposTexto[1];

    if (!campoProtocolo || !campoChave) {
      return res.status(200).json({
        ok: false,
        tipo: 'aviso',
        mensagem: 'O portal respondeu, mas os campos de Protocolo/Chave não foram identificados automaticamente (pode haver tela de aviso ou bloqueio).',
        debug: {
          statusHttp: getRes.status,
          temCaptcha,
          formName,
          camposTexto,
          trechoPagina: limparHtml(htmlInicial).slice(0, 600)
        }
      });
    }

    // 2. Monta payload JSF e faz o POST oculto
    const params = new URLSearchParams();
    if (formName) params.append(formName, formName);
    for (const [k, v] of Object.entries(camposOcultos)) {
      params.append(k, v);
    }
    params.set(campoProtocolo, protocolo.trim());
    params.set(campoChave, chave.trim());
    if (viewState) params.set('javax.faces.ViewState', viewState);
    if (botaoSubmit.name) params.set(botaoSubmit.name, botaoSubmit.value);

    const postRes = await fetch(postUrl, {
      method: 'POST',
      headers: {
        ...headersBase,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cookie': cookieHeader,
        'Referer': getRes.url,
        'Origin': new URL(getRes.url).origin
      },
      body: params.toString(),
      redirect: 'follow'
    });

    const contentType = (postRes.headers.get('content-type') || '').toLowerCase();

    // Caso 1: O portal devolveu o PDF diretamente
    if (contentType.includes('application/pdf') || contentType.includes('application/octet-stream')) {
      const buffer = Buffer.from(await postRes.arrayBuffer());
      return res.status(200).json({
        ok: true,
        tipo: 'pdf',
        mensagem: 'Contrato Social encontrado e baixado com sucesso!',
        arquivoBase64: buffer.toString('base64'),
        nomeArquivo: `contrato_${protocolo.replace(/\D/g, '') || 'jucemg'}.pdf`
      });
    }

    // Caso 2: O portal devolveu HTML (mensagem de mais recente, erro ou link para download)
    const htmlResposta = await postRes.text();
    const textoLimpo = limparHtml(htmlResposta);

    const existeMaisRecente = /mais recente|novo ato|arquivamento posterior|altera[çc][ãa]o posterior|substitu[íi]d[oa]|n[ãa]o [ée] o mais atual/i.test(textoLimpo);
    const naoEncontrado = /n[ãa]o encontrado|inv[áa]lid[oa]|incorret[oa]|nenhum registro|dados n[ãa]o conferem/i.test(textoLimpo);

    // Tenta extrair mensagens destacadas do JSF/PrimeFaces
    const msgsJsf = [];
    const regexMsg = /<(?:span|li|div)[^>]*class=["'][^"']*(?:message|erro|error|warn|aviso|alert|info)[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|li|div)>/gi;
    let m;
    while ((m = regexMsg.exec(htmlResposta)) !== null) {
      const t = limparHtml(m[1]);
      if (t.length > 5 && !msgsJsf.includes(t)) msgsJsf.push(t);
    }

    let tipo = 'info';
    let mensagem = msgsJsf.join(' | ') || 'Consulta concluída. Verifique o retorno do portal abaixo.';

    if (existeMaisRecente) {
      tipo = 'mais_recente';
      mensagem = msgsJsf.join(' | ') || 'Atenção: O portal indicou que existe um contrato/ato mais recente para esta empresa.';
    } else if (naoEncontrado) {
      tipo = 'erro';
      mensagem = msgsJsf.join(' | ') || 'Protocolo ou Chave Aleatória não encontrados ou inválidos.';
    } else if (temCaptcha) {
      tipo = 'captcha';
      mensagem = 'O portal exige resolução de CAPTCHA, o que impede a consulta 100% oculta.';
    }

    return res.status(200).json({
      ok: !naoEncontrado && !temCaptcha,
      tipo,
      mensagem,
      debug: {
        statusHttp: postRes.status,
        contentType,
        temCaptcha,
        camposDetectados: { formName, campoProtocolo, campoChave, botaoSubmit },
        trechoResposta: textoLimpo.slice(0, 1000)
      }
    });

  } catch (err) {
    return res.status(500).json({
      ok: false,
      tipo: 'erro',
      mensagem: 'Não foi possível conectar ao portal da Junta Comercial.',
      debug: { erro: err.message }
    });
  }
};

function limparHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
