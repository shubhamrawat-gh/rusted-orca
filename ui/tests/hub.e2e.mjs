import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 4192, strictPort: false } });
let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 880 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', err => console.error(err));
  await page.goto(server.resolvedUrls.local[0]);
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Open orchestration').waitFor();
  await page.evaluate(() => {
    const saved = {};
    window.launches=[];
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      invoke:async (name, args) => {
        if(name==='launch_agent'){
          window.launches.push(args);
          return {id:'launched'+window.launches.length,worktree_id:args.worktreeId,agent_preset:args.presetId,agent_status:'idle',title:'Mock agent',shell:'pwsh',cols:90,rows:24};
        }
        if(name==='terminal_diagnostics')return {last_output_lines:['Tests passed']};
        if(name!=='hub')throw Error('Not available in mock: '+name);
        const a=args.action;
        const rows=saved[a.kind]??={};
        if(a.op==='save')rows[a.id]=[a.id,a.title,Date.now(),a.body];
        if(a.op==='list')return Object.values(rows);
        if(a.op==='read')return rows[a.id]?.[3]??null;
        if(a.op==='delete')delete rows[a.id];
      }
    };
  });
  await button('Open orchestration').click();
  const view=page.getByLabel('Orchestration view');
  const spec=page.getByPlaceholder('What should the agent do?');
  const panel=page.getByRole('region',{name:'Project orchestration'});
  await view.selectOption('memory');
  await page.getByLabel('Project notes').fill('Run cargo test');
  await button('Save memory').click();
  await view.selectOption('mail');
  await page.getByPlaceholder('Message the project').fill('Ready to review');
  await button('Post').click();
  await panel.getByText('Ready to review').waitFor();
  await view.selectOption('memory');
  await page.waitForFunction(()=>document.querySelector('[aria-label="Project notes"]').value==='Run cargo test');
  await view.selectOption('task');
  await page.getByLabel('Agent',{exact:true}).selectOption('claude');
  await spec.fill('Check build');
  await button('Queue task').click();
  const launch=panel.getByRole('button',{name:'Launch',exact:true});
  await launch.waitFor();
  await page.getByLabel('Prerequisite').selectOption({label:'After Check build'});
  await page.getByLabel('Agent',{exact:true}).selectOption('codex');
  await spec.fill('Review branch');
  await button('Queue task').click();
  await panel.getByText(/Blocked/).waitFor();
  assert.equal(await launch.count(),1);
  await launch.click();
  await button('Preview recent output').click();
  await button('Confirm complete').click();
  await launch.click();
  await page.waitForFunction(()=>window.launches.length===2);
  const tasks=await page.evaluate(()=>window.launches);
  assert.deepEqual(tasks.map(t=>t.presetId),['claude','codex']);
  assert.ok(tasks[1].prompt.includes('Tests passed'));
  await view.selectOption('compare');
  await page.getByLabel('Compare worktree').selectOption({index:1});
  await page.getByPlaceholder('Shared prompt').fill('Test two branches');
  await button('Launch both').click();
  await page.waitForFunction(()=>window.launches.length===4);
  assert.equal(await page.evaluate(()=>new Set(window.launches.slice(-2).map(t=>t.worktreeId)).size),2);
  console.log('Memory, project messages, dependencies, cross-agent handoff and worktree comparison passed');
} finally {
  await browser?.close();
  await server.close();
}
