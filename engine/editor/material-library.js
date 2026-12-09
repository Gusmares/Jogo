/* NEON ENGINE — Biblioteca de materiais: busca e baixa do ambientCG e do Poly Haven, importa o que for baixado no 3D Textures / ShareTextures
   e aplica no objeto selecionado. Os arquivos ficam no projeto (assets/materiais/); o mapa guarda só o id (p.mat = 'lib_...'). */
'use strict';
const ML = { aba: 'meus', q: '', pagina: 0, instalados: [], pedido: 0 };

/* os instalados aparecem na lista de "Material" do inspetor */
function mlRegistrar(m) { const S = mapSurface(m.id); S.name = m.nome + ' (' + m.fonte + ')'; S.nomeCurto = m.nome; }
async function mlCarregar() {
  try { ML.instalados = (await edApi('materials')).materiais; ML.instalados.forEach(mlRegistrar); } catch (e) { console.warn('materiais:', e.message); }
}
const mlAceita = def => !!(def && def.type === 'prefab' && MAP_PREFABS[def.ref] && MAP_PREFABS[def.ref].params.mat !== undefined);
function mlAplicar(id) {
  if (TT.on) {                                                      // ferramenta de terreno aberta: a textura vira o pincel
    TT.brush = 'paint'; TT.pMat = id; renderInspector(); closeModal(); return edToast('Pinte o chão com o botão esquerdo. Shift apaga.', 4000);
  }
  const sel = ED.sel, def = sel && edKind(sel) === 'object' && edDef(sel);
  if (!mlAceita(def)) return edToast('Abra a ferramenta Terreno para pintar o chão com este material.', 5000);
  edChange(() => { def.p = Object.assign({}, def.p || {}, { mat: id, color: '#ffffff' }); });
  edReconcile(); renderInspector(); closeModal(); edToast('Material aplicado. Ctrl+Z desfaz.');
}

/* ajustes PBR do material (js/world/pbr-tecnicas.js): aparecem no painel do Terreno e no do objeto, mudam a cena na hora e ficam salvos no material.
   chao = true mostra também o que só existe no chão pintado (mistura por altura e projeção nas encostas). */
function mlAjustesUI(id, chao) {
  const m = ML.instalados.find(x => x.id === id); if (!m) return null;
  const aj = PbrTecnicas.normalizar(m.ajustes, id), box = el('div', { class: 'ed-mat-ajustes' }, el('h4', {}, 'Ajustes de ' + m.nome));
  const mostrarNaCena = () => { TerrenoMateriais.ajustar(id, aj); mapMaterialAjustes(id, aj); };
  const salvar = async novos => {
    try { const r = await edApi('materials-ajustes', { id, ajustes: novos }); m.ajustes = r.material.ajustes; } catch (e) { edToast('Não salvou o ajuste: ' + e.message, 5000); }
  };
  const marca = (nome, chave, dica) => {
    const c = el('input', { type: 'checkbox', 'data-ajuste': chave }); c.checked = aj[chave] > 0.5;
    c.addEventListener('change', () => { aj[chave] = c.checked ? 1 : 0; mostrarNaCena(); salvar(aj); });
    return el('label', { class: 'ed-mat-marca', title: dica }, c, nome);
  };
  const linha = (nome, dica, r, v) => el('div', { class: 'ed-field', title: dica }, el('span', { class: 'ed-lab' }, nome), el('div', { class: 'ed-slider' }, r, v));
  const barra = (nome, chave, dica, passo, texto) => {
    const [min, max] = PbrTecnicas.FAIXAS[chave]; texto = texto || (n => Math.round(n * 100) + '%');
    const v = el('span', { class: 'ed-sv' }, texto(aj[chave])), r = el('input', { type: 'range', min, max, step: passo || 0.05, value: aj[chave], 'data-ajuste': chave });
    r.addEventListener('input', () => { aj[chave] = +r.value; v.textContent = texto(aj[chave]); mostrarNaCena(); });
    r.addEventListener('change', () => salvar(aj));
    return linha(nome, dica, r, v);
  };
  const tamanho = () => {
    const v = el('span', { class: 'ed-sv' }, m.metros + ' m'), r = el('input', { type: 'range', min: 0.5, max: 12, step: 0.5, value: m.metros, 'data-ajuste': 'metros' });
    r.addEventListener('input', () => { v.textContent = r.value + ' m'; });
    r.addEventListener('change', async () => {
      try { const res = await edApi('materials-size', { id, metros: r.value }); Object.assign(m, res.material); mapMaterialTamanho(id, m.metros); TerrenoMateriais.recarregar(id); } catch (e) { edToast(e.message, 5000); }
    });
    return linha('Tamanho', 'Quantos metros uma repetição da textura cobre. Maior = pedras maiores e menos repetição.', r, v);
  };
  box.append(
    barra('Profundidade 3D', 'profundidade', 'Quanto as frestas afundam, com sombra própria. Visto de perto.', 0.5, n => n + ' cm'),
    tamanho(),
    barra('Brilho', 'brilho', 'Clareia texturas escuras. No jogo a imagem fica mais escura que no editor.'),
    barra('Relevo', 'relevo', 'Intensidade das pequenas saliências na luz (mapa normal).'),
    barra('Fosco', 'rugosidade', 'Abaixo de 100% brilha mais; acima fica mais fosco.'),
    dobra('Mais ajustes', ...[
      marca('Anti-repetição', 'antiRepeticao', 'Disfarça o desenho repetido. Desligue em tijolo, piso e tábua, que têm linhas alinhadas.'),
      barra('Giro dos pedaços', 'giro', 'Quanto cada pedaço da anti-repetição pode girar. 0% só desloca.'),
      chao ? barra('Mistura nas bordas', 'mistura', 'Nas bordas da pintura as partes altas (pedras) aparecem antes das baixas (frestas). 0% é um degradê simples.') : null,
      barra('Manchas', 'variacao', 'Variação de claro e escuro em escala de metros.'),
      chao ? marca('Não esticar em encostas', 'triplanar', 'Projeta a textura de lado nos barrancos (projeção triplanar).') : null
    ].filter(Boolean)),
    el('div', { class: 'ed-actions' }, el('button', { title: 'Volta aos valores de fábrica', onclick: async () => {
      await salvar({}); Object.assign(aj, PbrTecnicas.normalizar(m.ajustes, id)); mostrarNaCena(); renderInspector();
    } }, 'Voltar ao padrão')));
  return box;
}

/* categorias pelo nome que o site dá ("Rock 063", "Paving Stones 070"...) */
const ML_CATS = [['Rochas', /rock|stone(?!s)|cliff|rocha|pedra/i], ['Pisos', /paving|brick|concrete|tile(?!s \d)|plaster|wood|plank|marble|tijolo|piso/i], ['Terra', /ground|gravel|soil|mud|sand|dirt|clay|snow|terra|areia|brita/i],
  ['Grama', /grass|moss|leaves|forest|grama|folha/i], ['Ruas', /road|asphalt|asfalto/i], ['Prédios', /facade|roof|window|fachada|telha/i]];
const mlCategoria = nome => (ML_CATS.find(([, re]) => re.test(nome)) || ['Outros'])[0];
/* busca e categorias para uma grade cujos filhos têm data-nome: só esconde/mostra, sem recriar (não perde o cursor) */
function mlFiltro(grade) {
  const campo = el('input', { type: 'search', placeholder: 'Buscar textura…', value: ML.filtro || '', 'aria-label': 'Buscar textura' }), chips = el('div', { class: 'ed-chips' });
  const aplicar = () => {
    const q = (ML.filtro || '').toLowerCase();
    for (const c of grade.children) if (c.dataset.nome !== undefined) c.hidden = !!((q && !c.dataset.nome.toLowerCase().includes(q)) || (ML.cat && mlCategoria(c.dataset.nome) !== ML.cat));
    for (const b of chips.children) b.classList.toggle('on', (b.dataset.cat || '') === (ML.cat || ''));
  };
  const temCats = new Set(ML.instalados.map(m => mlCategoria(m.nome)));
  if (ML.cat && !temCats.has(ML.cat)) ML.cat = '';
  for (const nome of ['', ...ML_CATS.map(c => c[0]), 'Outros']) if (!nome || temCats.has(nome))
    chips.append(el('button', { 'data-cat': nome, onclick: () => { ML.cat = nome; aplicar(); grade.scrollTop = 0; } }, nome || 'Todas'));
  campo.addEventListener('input', () => { ML.filtro = campo.value; aplicar(); });
  aplicar();
  return el('div', { class: 'ed-filtro' }, campo, chips);
}

function openMaterials() {
  const corpo = el('div', { class: 'ed-mat' });
  const abas = el('div', { class: 'ed-mat-abas' }), area = el('div', {});
  for (const [id, nome] of [['meus', 'Meus materiais'], ['ambientcg', 'ambientCG'], ['polyhaven', 'Poly Haven'], ['importar', 'Importar']])
    abas.append(el('button', { 'data-aba': id, onclick: () => { ML.aba = id; ML.q = ''; ML.pagina = 0; mostrar(); } }, nome));
  corpo.append(abas, area);

  const cartao = (nome, miniatura, ...acoes) => el('div', { class: 'ed-mat-card' }, miniatura ? el('img', { src: miniatura, alt: '', loading: 'lazy' }) : el('div', { class: 'ed-mat-vazio' }), el('span', { title: nome }, nome), ...acoes);

  function meus() {
    if (!ML.instalados.length) return area.append(el('p', { class: 'ed-hint' }, 'Nenhum material ainda. Baixe um do ambientCG ou do Poly Haven, ou use a aba Importar.'));
    const g = el('div', { class: 'ed-mat-grade' });
    for (const m of ML.instalados) {
      const tam = el('input', { type: 'number', min: 0.1, max: 100, step: 0.1, value: m.metros });
      tam.addEventListener('change', async () => {
        try { const r = await edApi('materials-size', { id: m.id, metros: tam.value }); Object.assign(m, r.material); tam.value = m.metros; mapMaterialTamanho(m.id, m.metros); TerrenoMateriais.recarregar(m.id); } catch (e) { edToast(e.message, 5000); }
      });
      const c = cartao(m.nome, 'assets/materiais/' + m.id + '/' + m.mapas.cor, el('label', { title: 'Quantos metros uma repetição da textura cobre' }, 'Tamanho (m)', tam), el('button', { class: 'primary', onclick: () => mlAplicar(m.id) }, 'Usar'));
      c.dataset.nome = m.nome; g.append(c);
    }
    area.append(el('p', { class: 'ed-hint' }, 'Com a ferramenta Terreno aberta, o material de "Usar" vira o pincel de pintar o chão.'), mlFiltro(g), g);
  }

  function site(fonte) {
    const campo = el('input', { type: 'text', placeholder: 'Buscar em inglês: brick, asphalt, wood, grass, concrete…', value: ML.q });
    const procurar = () => { ML.q = campo.value.trim(); ML.pagina = 0; mostrar(); };
    campo.addEventListener('keydown', e => { if (e.key === 'Enter') procurar(); });
    const lista = el('div', { class: 'ed-mat-grade' }), pe = el('div', { class: 'ed-actions' }), aviso = el('p', { class: 'ed-hint' }, 'Procurando…');
    area.append(el('div', { class: 'ed-mat-busca' }, campo, el('button', { onclick: procurar }, 'Buscar')), aviso, lista, pe,
      el('p', { class: 'ed-hint' }, fonte === 'polyhaven' ? 'Powered by Poly Haven · texturas CC0 · download em 1K.' : 'ambientCG · texturas CC0 · download em 1K.'));
    const pedido = ++ML.pedido;
    edApi('materials-search?' + new URLSearchParams({ fonte, q: ML.q, pagina: ML.pagina })).then(r => {
      if (pedido !== ML.pedido) return;
      aviso.textContent = r.total ? r.total + ' materiais' : 'Nada encontrado. Tente uma palavra em inglês.';
      for (const it of r.itens) {
        const ja = ML.instalados.find(m => m.origem && m.origem.endsWith('/' + it.id));
        const b = el('button', {}, ja ? 'Usar' : 'Baixar');
        let instalado = ja;
        b.addEventListener('click', async () => {
          if (instalado) return mlAplicar(instalado.id);
          b.disabled = true; b.textContent = 'Baixando…';
          try { instalado = (await edApi('materials-download', { fonte, id: it.id })).material; await mlCarregar(); renderInspector(); b.textContent = 'Usar'; }
          catch (e) { b.textContent = 'Baixar'; edToast('Não baixou: ' + e.message, 6000); }
          b.disabled = false;
        });
        lista.append(cartao(it.nome, it.miniatura, b));
      }
      if (r.total > r.porPagina) pe.append(el('button', { disabled: !ML.pagina, onclick: () => { ML.pagina--; mostrar(); } }, '← Anterior'), el('span', {}, 'Página ' + (ML.pagina + 1) + ' de ' + Math.ceil(r.total / r.porPagina)),
        el('button', { disabled: (ML.pagina + 1) * r.porPagina >= r.total, onclick: () => { ML.pagina++; mostrar(); } }, 'Próxima →'));
    }).catch(e => { if (pedido === ML.pedido) aviso.textContent = 'Não consegui acessar: ' + e.message; });
  }

  function importar() {
    const trazer = async dir => {
      try {
        const r = await edApi('pick', { title: dir ? 'Pasta do material' : 'Material (.zip ou imagem)', dir, filters: dir ? [] : [{ name: 'Material', extensions: ['zip', 'jpg', 'jpeg', 'png', 'webp'] }] });
        if (!r.files.length) return;
        const m = (await edApi('materials-import', { path: r.files[0] })).material; await mlCarregar(); renderInspector(); ML.aba = 'meus'; mostrar();
        edToast('Importado: ' + m.nome + (m.mapas.normal ? '' : ' (sem relevo)'), 4000);
      } catch (e) { edToast('Não importou: ' + e.message, 6000); }
    };
    const abrir = s => edApi('materials-site', { site: s }).then(r => { if (!r.aberto) window.open(r.url, '_blank', 'noopener'); }).catch(e => edToast(e.message, 5000));
    area.append(
      el('p', {}, '3D Textures e ShareTextures não deixam outro programa baixar sozinho. Baixe no site e traga o arquivo para cá.'),
      el('div', { class: 'ed-actions' }, el('button', { onclick: () => abrir('textures3d') }, 'Abrir 3D Textures'), el('button', { onclick: () => abrir('sharetextures') }, 'Abrir ShareTextures')),
      el('div', { class: 'ed-actions' }, el('button', { class: 'primary', onclick: () => trazer(false) }, 'Importar .zip ou imagem'), el('button', { onclick: () => trazer(true) }, 'Importar pasta')));
  }

  function mostrar() {
    ML.pedido++; area.textContent = '';
    for (const b of abas.children) b.classList.toggle('on', b.dataset.aba === ML.aba);
    if (ML.aba === 'meus') meus(); else if (ML.aba === 'importar') importar(); else site(ML.aba);
  }
  modal('Biblioteca de materiais', corpo, true);
  mlCarregar().then(mostrar);
}
