import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Leitura mínima de TOML: seções [a.b] e chaves simples, suficiente para este arquivo.
function parse(text){
  const out={};let section='';
  for(const raw of text.split(/\r?\n/)){
    const line=raw.replace(/\s+#.*$/,'').trim();
    if(!line||line.startsWith('#'))continue;
    const header=line.match(/^\[([^\]]+)\]$/);
    if(header){section=header[1];continue}
    const [key,...rest]=line.split('=');
    out[(section?section+'.':'')+key.trim()]=JSON.parse(rest.join('=').trim());
  }
  return out;
}

test('a configuração do Supabase Auth exige e-mail confirmado e redirecionamentos exatos',async()=>{
  const config=parse(await readFile(new URL('../supabase/config.toml',import.meta.url),'utf8'));
  assert.equal(config['auth.email.enable_confirmations'],true);
  assert.equal(config['auth.email.secure_password_change'],true);
  assert.equal(config['auth.email.double_confirm_changes'],true);
  assert.equal(config['auth.site_url'],'https://atendadot.com');
  for(const url of config['auth.additional_redirect_urls'])assert.match(url,/^https:\/\/(www\.)?atendadot\.com\/login$/,'sem curingas nem domínios de prévia');
  assert.equal(config['auth.enable_refresh_token_rotation'],true);
});

test('envia a recuperação em português com o link de redefinição do Supabase',async()=>{
  const config=parse(await readFile(new URL('../supabase/config.toml',import.meta.url),'utf8'));
  const recovery=config['auth.email.template.recovery.content_path'];
  const html=await readFile(new URL('../'+recovery,import.meta.url),'utf8');
  assert.equal(config['auth.email.template.recovery.subject'],'Redefina sua senha da Atenda');
  assert.match(html,/<html lang="pt-BR">/);
  assert.match(html,/href="\{\{ \.ConfirmationURL \}\}"[^>]*>Escolher nova senha<\/a>/);
});
