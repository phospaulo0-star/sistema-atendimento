import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const statusEl = document.getElementById('status');
const formArea = document.getElementById('formArea');
const saveButton = document.getElementById('save');
const passwordEl = document.getElementById('password');
const confirmEl = document.getElementById('confirm');

function status(message, ok = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle('ok', ok);
}

async function iniciar() {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  const query = new URLSearchParams(window.location.search);
  const errorCode = fragment.get('error_code') || query.get('error_code');
  if (errorCode) {
    status(errorCode === 'otp_expired'
      ? 'Este link expirou ou já foi utilizado. Solicite um novo e-mail de recuperação.'
      : 'O link de recuperação não é válido. Solicite um novo e-mail.');
    return;
  }

  const accessToken = fragment.get('access_token');
  const refreshToken = fragment.get('refresh_token');
  if (!accessToken || !refreshToken || fragment.get('type') !== 'recovery') {
    status('Abra o link mais recente enviado pelo Supabase para este endereço.');
    return;
  }

  const response = await fetch('/auth/supabase-config', { cache: 'no-store' });
  const config = await response.json().catch(() => ({}));
  if (!response.ok || !config.url || !config.chave) {
    status('A recuperação ainda não foi habilitada no servidor de homologação. Nenhuma senha foi alterada.');
    return;
  }

  const supabase = createClient(config.url, config.chave, {
    auth: { autoRefreshToken: true, persistSession: false, detectSessionInUrl: false }
  });
  const { error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken
  });
  if (error) {
    status('Não foi possível validar este link. Solicite um novo e-mail de recuperação.');
    return;
  }

  // Remove os tokens da barra de endereço após estabelecer a sessão temporária.
  window.history.replaceState({}, document.title, window.location.pathname);
  formArea.classList.remove('hidden');
  status('Link validado. Cadastre uma nova senha exclusiva para esta conta.', true);

  saveButton.addEventListener('click', async () => {
    const password = passwordEl.value;
    const confirmation = confirmEl.value;
    if (password.length < 10) {
      status('A nova senha deve ter pelo menos 10 caracteres.');
      return;
    }
    if (password !== confirmation) {
      status('As duas senhas não coincidem.');
      return;
    }
    saveButton.disabled = true;
    const result = await supabase.auth.updateUser({ password });
    if (result.error) {
      status('Não foi possível salvar a senha. Verifique os requisitos e tente novamente.');
      saveButton.disabled = false;
      return;
    }
    passwordEl.value = '';
    confirmEl.value = '';
    formArea.classList.add('hidden');
    await supabase.auth.signOut();
    status('Senha alterada com sucesso. Agora podemos configurar o teste automatizado das duas contas.', true);
  });
}

iniciar().catch(() => status('Não foi possível iniciar a recuperação. Tente novamente mais tarde.'));
