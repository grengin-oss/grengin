// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

// Run against a local pnpm dev server with Playwright available. All API requests are mocked.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const origin = new URL(process.env.GRENGIN_UI_ORIGIN ?? 'http://127.0.0.1:5173').origin;
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(origin).hostname));
const browser = await chromium.launch({ headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
const starter = JSON.parse(await readFile(new URL('../src/lib/admin/data/openai-compatible.provider.json', import.meta.url)));
const key = starter.id;
const declared = (id) => ({ id, name: id, modelType: 'text_generator', capabilities: { chat: { streaming: true } } });
const row = ({ id, name }) => ({ model_id: id, display_name: name, model_type: 'text_generator', is_whitelisted: false });
const conflict = { detail: { type: 'rich', code: 5002, description: 'Conflict', solution: '',
  description_key: 'error.db.conflict.description', solution_key: 'error.db.conflict.solution', params: { app: 'grengin' } } };

async function fixture({ models = [], existing = false, keyless = false, offline = false, refreshFailure = false,
  whitelist = [], defaultModel = null, testReply = null, listing = null, listingFailure = false } = {}) {
  const manifest = { ...starter, models: models.map(declared), ...(keyless ? { credentials: [] } : {}) };
  const context = await browser.newContext({viewport: {width: 1280, height: 900}});
  const events = {posts: 0, lists: 0, refreshes: 0, writes: [], lookups: 0};
  let engine = existing ? { engine_key: key, display_name: 'Saved engine', is_enabled: false,
    api_key_configured: !keyless, api_key_status: 'not_validated',
    plugin_config: { manifest, configuration: { region: 'existing' } },
    default_model: defaultModel, whitelisted_models: whitelist } : null;
  await context.addInitScript(() => {
    localStorage.setItem('grengin_access_token', 'synthetic-test-token');
    localStorage.setItem('grengin_user', JSON.stringify({id:'synthetic', email:'test@example.invalid', name:'Test user'}));
  });
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.slice(4);
    const method = req.method();
    const reply = (json, status = 200) => route.fulfill({json, status});
    if (path === '/me/permissions') return reply({permissions:{'ai_platform:view':'*','ai_platform:manage':'*'}});
    if (path === '/admin/branding') return reply({name:'Grengin',settings:{}});
    if (path === '/discovery/ai-providers' || path === '/models') return reply({providers:[],categories:[]});
    if (path === '/admin/ai-engines/plugin-schema') return reply({type:'object'});
    if (path === '/admin/ai-engines/plugin-validate') {
      const config = req.postDataJSON().plugin_config;
      return reply({valid:true,engine_key:key,name:'Test engine',
        models:config.manifest.models.map(({id,name}) => ({key:id,name})),
        credential_required:!keyless,capabilities:{chat:{streaming:true},modelListing:true}});
    }
    if (path === '/admin/ai-engines' && method === 'POST') {
      events.posts++;
      if (engine) return reply(conflict, 409);
      const {api_key, ...created} = req.postDataJSON();
      engine = { ...created, engine_key:key, api_key_configured:!!api_key, api_key_status:'not_validated' };
      return reply(engine, 201);
    }
    if (path === '/admin/ai-engines') {
      events.lists++;
      if (events.posts && refreshFailure) return reply({detail:'Refresh failed'}, 503);
      return reply(engine ? [engine] : []);
    }
    if (path === `/admin/ai-engines/${key}/test`) {
      if (testReply) return reply(testReply);
      if (!offline) return reply({valid:true,mode:'model_list',models_available:1,error_class:null});
      return reply({valid:false,mode:'model_list',models_available:null,error_class:'http_status',
        model_results:{discovery:{status:'failed',error_class:'http_status'},models:engine.plugin_config.manifest.models.map(row)}});
    }
    if (path === `/admin/ai-engines/${key}/models`) {
      events.refreshes++;
      if (listingFailure) return reply({detail:'Service unavailable'}, 503);
      return reply(listing ?? {models:[row({id:'live-only',name:'Live model'})]});
    }
    if (path === `/admin/ai-engines/${key}` && method === 'PUT') {
      events.writes.push(req.postDataJSON());
      engine = {...engine,...events.writes.at(-1)};
      return reply(engine);
    }
    if (path === `/admin/ai-engines/${key}`) {
      events.lookups++;
      return reply(engine);
    }
    if (path.includes('/stream')) return route.fulfill({status:200,contentType:'text/event-stream',body:': mock\n\n'});
    return reply(path === '/me/metadata' ? {metadata:{}} : {});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(`${origin}/admin/ai-engines`, {waitUntil:'domcontentloaded'});
  const button = (name) => page.getByRole('button',{name,exact:true}).first();
  async function startInstall() {
    await button('Add Custom Engine').click();
    await page.locator('#ai-engine-custom-plugin').fill(JSON.stringify(manifest,null,2));
    if (!keyless) await page.locator('#ai-engine-custom-key').fill('synthetic-key');
    await button('Install (disabled)').click();
  }
  return {context,page,button,startInstall,events,engine:()=>engine};
}

try {
  {
    const f = await fixture({models:['pinned'],refreshFailure:true});
    await f.startInstall();
    await f.button('Test connection').click();
    const live = f.page.getByRole('checkbox',{name:'Live model',exact:true});
    const pinned = f.page.getByRole('checkbox',{name:'pinned',exact:true});
    await pinned.uncheck();
    await f.button('Enable now').waitFor();
    assert.ok(await f.button('Enable now').isDisabled());
    await pinned.check();
    await live.check();
    await live.uncheck();
    await live.check();
    assert.equal(f.events.refreshes,1);
    assert.equal(f.events.writes.length,0);
    assert.equal(f.events.posts,1,'even a failing list refresh must not require reinstall');
    await f.button('Enable now').click();
    await f.page.locator('#ai-engine-custom-plugin').waitFor({state:'hidden'});
    assert.deepEqual(f.events.writes,[{is_enabled:true,whitelisted_models:['pinned','live-only'],default_model:'pinned'}]);
    await f.context.close();
    console.log('Installed with one live discovery, stable model options and one combined enable write.');
  }
  {
    const f = await fixture({offline:true});
    await f.startInstall();
    await f.button('Test connection').click();
    await f.page.getByText('The test didn’t pass.',{exact:true}).waitFor();
    assert.equal(await f.button('Enable with configured models').count(),0);
    await f.page.locator('#custom-manual-model-id').fill('local/manual-model');
    await f.button('Add model').click();
    await f.button('Save & re-test').click();
    await f.button('Enable with configured models').click();
    await f.page.locator('#ai-engine-custom-plugin').waitFor({state:'hidden'});
    assert.equal(f.engine().plugin_config.manifest.models[0].id,'local/manual-model');
    assert.deepEqual(f.engine().whitelisted_models,['local/manual-model']);
    assert.equal('api_key' in f.events.writes[0],false,'do not resubmit the saved key');
    assert.equal(f.events.refreshes,0,'use the models in the test response');
    await f.context.close();
    console.log('Visible live failure, manual model saved and explicitly enabled.');
  }
  {
    const f = await fixture({existing:true});
    await f.startInstall();
    await f.page.getByText(`An engine with ID ${key} is already installed.`,{exact:false}).waitFor();
    await f.button('Open existing engine').click();
    await f.button('Test connection').waitFor();
    assert.equal(f.events.posts,1);
    assert.equal(f.events.lookups,1);
    assert.equal(f.events.writes.length,0);
    await f.context.close();
    console.log('Duplicate ID opens the saved engine without overwriting it.');
  }
  {
    const f = await fixture({existing:true,keyless:true});
    await f.button('Configure Engine').click();
    await f.page.locator('#config-manual-model-id').fill('local/keyless');
    await f.button('Add model').click();
    await f.button('Save Changes').click();
    await f.page.locator('#config-manual-model-id').waitFor({state:'hidden'});
    assert.deepEqual(f.engine().whitelisted_models,['local/keyless']);
    assert.equal(f.engine().plugin_config.configuration.region,'existing');
    assert.equal(f.events.writes.length,1);
    await f.context.close();
    console.log('Keyless engines remain configurable, including manual model setup.');
  }
  {
    // A configuration-only test cannot re-check the key, so an earlier rejection must still block Enable.
    const f = await fixture({existing:true,models:['pinned'],whitelist:['pinned'],defaultModel:'pinned',
      testReply:{valid:true,mode:'configuration',models_available:null,error_class:null,api_key_status:'invalid'}});
    await f.startInstall();
    await f.button('Open existing engine').click();
    await f.button('Test connection').click();
    await f.page.getByText('The provider rejected the API key.',{exact:false}).waitFor();
    assert.equal(await f.page.getByText('Configuration checked.').count(),0,'a rejected key is not shown as checked');
    await f.page.getByText('The test didn’t pass.').waitFor();
    assert.ok(await f.button('Enable now').isDisabled(),'a rejected key must not be offered Enable');
    assert.equal(f.events.writes.length,0);
    await f.context.close();
    console.log('A recorded key rejection blocks Enable after a configuration-only test.');
  }
  {
    // Configure during a listing outage keeps the saved live-only model visible and selected.
    const f = await fixture({existing:true,models:['pinned'],whitelist:['live-only'],defaultModel:'live-only',
      listing:{models:[row({id:'pinned',name:'pinned'})],discovery:{status:'failed',error_class:'http_status'}}});
    await f.button('Configure Engine').click();
    const saved = f.page.getByRole('checkbox',{name:'live-only',exact:true});
    await saved.waitFor();
    assert.ok(await saved.isChecked(),'the saved model stays selected');
    await f.button('Save Changes').click();
    await f.page.locator('#config-manual-model-id').waitFor({state:'hidden'});
    assert.deepEqual(f.engine().whitelisted_models,['live-only']);
    assert.equal(f.engine().default_model,'live-only');
    await f.context.close();
    console.log('Configure keeps saved live-only models editable while the listing fails.');
  }
  {
    // The models request itself failing must not hide saved live-only models either.
    const f = await fixture({existing:true,models:['pinned'],whitelist:['live-only'],defaultModel:'live-only',listingFailure:true});
    await f.button('Configure Engine').click();
    const saved = f.page.getByRole('checkbox',{name:'live-only',exact:true});
    await saved.waitFor();
    assert.ok(await saved.isChecked(),'the saved model stays selected');
    await f.button('Save Changes').click();
    await f.page.locator('#config-manual-model-id').waitFor({state:'hidden'});
    assert.deepEqual(f.engine().whitelisted_models,['live-only']);
    assert.equal(f.engine().default_model,'live-only');
    await f.context.close();
    console.log('Configure keeps saved live-only models editable when the models request fails.');
  }
  {
    // Check All during a listing outage must keep the saved live-only model shown in the dialog.
    const f = await fixture({existing:true,models:['pinned'],whitelist:['live-only'],defaultModel:'live-only',
      listing:{models:[row({id:'pinned',name:'pinned'})],discovery:{status:'failed',error_class:'http_status'}}});
    await f.button('Configure Engine').click();
    const saved = f.page.getByRole('checkbox',{name:'live-only',exact:true});
    await saved.waitFor();
    await f.button('Check All').click();
    assert.ok(await saved.isChecked(),'Check All keeps the saved model checked');
    assert.ok(await f.page.getByRole('checkbox',{name:'pinned',exact:true}).isChecked());
    await f.button('Save Changes').click();
    await f.page.locator('#config-manual-model-id').waitFor({state:'hidden'});
    assert.deepEqual([...f.engine().whitelisted_models].sort(),['live-only','pinned']);
    assert.equal(f.engine().default_model,'live-only');
    await f.context.close();
    console.log('Check All keeps saved live-only models during a listing outage.');
  }
} finally {
  await browser.close();
}
