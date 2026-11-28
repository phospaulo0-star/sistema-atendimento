(() => {
  const $ = (id) => document.getElementById(id);
  const labels = {A:'Pavilhão A',B:'Pavilhão B',C:'Pavilhão C / Disciplinar',D:'Pavilhão D / CP',VIRTUAL:'Virtual'};
  const geradores = ['ADMINISTRADOR','CHEFE','AUXILIAR'];
  let usuario = null;
  let contaAtual = null;
  let senhaGerada = '';
  async function api(path, options={}) {
    const response = await fetch(path, {credentials:'same-origin', ...options, headers:{'Content-Type':'application/json', ...(options.headers||{})}});
    let data = {};
    try { data = await response.json(); } catch {}
    if (!response.ok) {
      const errors = {
        CREDENCIAIS_INVALIDAS:'Login ou senha pessoal incorretos.',
        TENTE_NOVAMENTE_MAIS_TARDE:'Muitas tentativas. Aguarde 15 minutos e tente novamente.',
        SESSAO_NAO_AUTENTICADA:'Sua sessão não está ativa. Entre novamente.',
        SENHA_DIARIA_INVALIDA_OU_VENCIDA:'Senha diária incorreta ou vencida.',
        SEM_ACESSO_A_CONTA:'Seu usuário não possui acesso a esta conta.',
        ORIGEM_NAO_PERMITIDA:'Origem da solicitação não autorizada.'
      };
      throw new Error(errors[data.erro] || 'Não foi possível concluir. Tente novamente.');
    }
    return data;
  }
  function show(id) { ['loginCard','dailyCard','readyCard'].forEach(x=>$(x).classList.toggle('hidden',x!==id)); }
  function msg(id,text,ok=false){$(id).textContent=text;$(id).classList.toggle('ok',ok);}
  function montarContas(u) {
    const contas = geradores.includes(u.perfil) ? Object.keys(labels) : (u.contas||[]);
    $('conta').replaceChildren();
    contas.forEach(c=>{if(!labels[c])return;const o=document.createElement('option');o.value=c;o.textContent=labels[c];$('conta').append(o);});
    if (!contas.length) throw new Error('Nenhuma conta operacional está vinculada ao seu usuário. Procure o administrador.');
    const contaSalva = sessionStorage.getItem('confere_conta_atual');
    if (contas.includes(contaSalva)) $('conta').value = contaSalva;
    contaAtual=$('conta').value;
    $('generator').classList.toggle('hidden',!geradores.includes(u.perfil));
  }
  function mostrarAcessoLiberado(contaCodigo) {
    const nome=usuario.nome_exibicao||usuario.login;
    $('readyTitle').textContent='Bem-vindo, '+nome;
    $('readyIntro').textContent='Acesso liberado para '+labels[contaCodigo]+'.';
    contaAtual=contaCodigo;
    show('readyCard');
  }
  async function verificarValidacaoSalva() {
    const contaCodigo=$('conta').value;
    const status=await api('/daily-password/status?contaCodigo='+encodeURIComponent(contaCodigo));
    if (status.validada) {
      sessionStorage.setItem('confere_conta_atual',contaCodigo);
      mostrarAcessoLiberado(contaCodigo);
      return true;
    }
    show('dailyCard');
    return false;
  }
  async function restaurarSessao() {
    try {
      const data=await api('/auth/me');
      usuario=data.usuario;
      montarContas(usuario);
      await verificarValidacaoSalva();
    } catch { show('loginCard'); }
  }
  $('loginForm').addEventListener('submit',async e=>{
    e.preventDefault();$('loginButton').disabled=true;msg('loginMessage','');
    try {
      await api('/auth/login',{method:'POST',body:JSON.stringify({login:$('login').value,senha:$('senha').value})});
      const data=await api('/auth/me');usuario=data.usuario;montarContas(usuario);$('senha').value='';show('dailyCard');
    } catch(err){msg('loginMessage',err.message);}
    finally{$('loginButton').disabled=false;}
  });
  $('conta').addEventListener('change',async()=>{contaAtual=$('conta').value;sessionStorage.setItem('confere_conta_atual',contaAtual);$('generatedBox').classList.add('hidden');senhaGerada='';if(usuario){try{await verificarValidacaoSalva();}catch{show('dailyCard');}}});
  $('validateButton').addEventListener('click',async()=>{
    $('validateButton').disabled=true;msg('dailyMessage','');
    try {
      await api('/daily-password/validate',{method:'POST',body:JSON.stringify({contaCodigo:$('conta').value,senha:$('senhaDiaria').value})});
      sessionStorage.setItem('confere_conta_atual',$('conta').value);
      $('senhaDiaria').value='';mostrarAcessoLiberado($('conta').value);
    } catch(err){msg('dailyMessage',err.message);}
    finally{$('validateButton').disabled=false;}
  });
  $('generateButton').addEventListener('click',async()=>{
    $('generateButton').disabled=true;$('generatedBox').classList.add('hidden');senhaGerada='';
    try {
      const d=await api('/daily-password/generate',{method:'POST',body:JSON.stringify({contaCodigo:$('conta').value})});
      senhaGerada=d.senha;$('generatedPassword').textContent=senhaGerada;
      $('generatedValidity').textContent='Válida de '+new Date(d.validFrom).toLocaleString('pt-BR')+' até '+new Date(d.validUntil).toLocaleString('pt-BR')+'.';
      $('generatedBox').classList.remove('hidden');
    } catch(err){msg('dailyMessage',err.message);}
    finally{$('generateButton').disabled=false;}
  });
  $('copyButton').addEventListener('click',async()=>{
    try{await navigator.clipboard.writeText(senhaGerada);msg('dailyMessage','Senha copiada. Distribua por canal seguro.',true);}
    catch{msg('dailyMessage','Não foi possível copiar automaticamente. Selecione e copie a senha exibida.',false);}
  });
  async function sair(){
    try{await api('/auth/logout',{method:'POST',body:'{}'});}catch{}
    usuario=null;contaAtual=null;senhaGerada='';sessionStorage.removeItem('confere_conta_atual');$('login').value='';$('senha').value='';$('senhaDiaria').value='';msg('loginMessage','');show('loginCard');
  }
  $('logoutButton').addEventListener('click',sair);$('logoutButtonReady').addEventListener('click',sair);
  restaurarSessao();
})();
