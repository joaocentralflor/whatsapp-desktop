const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const modalSource = fs.readFileSync(path.join(__dirname, '../src/settings-modal.js'), 'utf8');
const rendererSource = fs.readFileSync(path.join(__dirname, '../src/renderer.js'), 'utf8');

test('provedores, agentes e prompts abrem o editor dentro do modal novo', () => {
  for (const kind of ['provider', 'agent', 'prompt']) {
    assert.ok(
      modalSource.includes(`case 'edit-${kind}': editor = { kind: '${kind}'`),
      `${kind} ainda delega para o formulário antigo`,
    );
  }
  assert.ok(!modalSource.includes("case 'edit-provider': bridge()"), 'provedor ainda usa o formulário antigo');
  assert.ok(modalSource.includes("class: 'editor-overlay'"), 'editor não é montado dentro do modal');
  assert.ok(modalSource.includes("case 'editor-save': await saveEditor()"), 'ação de salvar o editor não existe');
});

test('mensagem rápida é montada no editor do modal, sem segundo backdrop', () => {
  assert.ok(rendererSource.includes('function showQuickMessageForm(message = {}, mountForm)'));
  assert.ok(rendererSource.includes("if (typeof mountForm === 'function')"));
  assert.ok(modalSource.includes('bridge().showQuickMessageForm?.(message, (form, focusInput) =>'));
});

test('a aba API / Tarefas usa as tarefas e os valores salvos vindos da API', () => {
  assert.ok(!modalSource.includes('const ERP_TASK_LABELS'), 'a tela ainda usa ids/labels fixos e desatualizados');
  assert.ok(modalSource.includes('Array.isArray(erpApiTasks?.tasks) ? erpApiTasks.tasks : []'), 'a lista não vem de api:tasks:list');
  assert.ok(modalSource.includes('task.edited ? badge('), 'o selo de personalizado não usa o campo edited');
  assert.ok(!modalSource.includes('cfg.customized'), 'a tela ainda procura um campo customized inexistente');
  assert.ok(modalSource.includes('data-task-id="'), 'as tarefas não podem ser identificadas no formulário');
});

test('a aba Pedidos lista os pedidos em tabela a partir de orders:list', () => {
  assert.ok(modalSource.includes("['ped', 'Pedidos', 'orders']"), 'a aba Pedidos não consta na navegação de Integrações');
  assert.ok(modalSource.includes("await api().erpInvoke('orders:list', { filter: 'all' })"), 'a lista não usa orders:list');
  assert.ok(modalSource.includes("erpTab === 'ped'") && modalSource.includes('html = viewErpOrders()'), 'a aba Pedidos não renderiza a tabela');
  assert.ok(modalSource.includes('class="erp-orders-wrap"') && modalSource.includes('class="erp-table"'), 'a lista não é tabelada');
  assert.ok(modalSource.includes("case 'erp-order-filter'") && modalSource.includes("case 'erp-orders-refresh'"), 'filtro e atualização da lista faltam');
  assert.ok(modalSource.includes('[data-role="erp-order-search"]'), 'a busca da lista de pedidos não existe');
});

test('salvar uma tarefa lê todos os campos da tarefa selecionada', () => {
  assert.ok(modalSource.includes('.find((node) => node.dataset.taskId === id)'), 'o formulário não é escopado pela tarefa');
  for (const key of ['method', 'path', 'searchParam', 'updatedAfterParam', 'limitParam', 'limit', 'responseListPath']) {
    assert.ok(modalSource.includes('data-task-field="' + key + '"'), `campo ${key} não é lido do formulário`);
  }
  for (const key of ['enabled', 'idempotency']) {
    assert.ok(modalSource.includes('data-task-check="' + key + '"'), `campo ${key} não é lido do formulário`);
  }
  assert.ok(modalSource.includes("pairs('query')") && modalSource.includes("pairs('headers')"));
  assert.ok(modalSource.includes("mappings('response')") && modalSource.includes("mappings('request')"));
});
