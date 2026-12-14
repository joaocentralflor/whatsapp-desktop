'use strict';

// Dados fictícios usados somente pelos testes automatizados; não vêm de nenhum ERP real.

function createMockData() {
  const now = new Date().toISOString();
  const products = [
    {
      id: 'p1', sku: 'CV-001', name: 'Carrinho de vime para boneca',
      description: 'Carrinho artesanal em vime natural com rodas de madeira. Altura 28 cm.',
      price: 89.9, stock: 14, image_url: '/products/p1/image',
      variations: ['Natural', 'Rosa'], updated_at: now, status: true, tag: 'infantil', categoria_id: '2',
    },
    {
      id: 'p2', sku: 'SP-RN-ROS', name: 'Sapatinho de crochê rosa RN',
      description: 'Sapatinho de crochê com laço de cetim. Tamanho RN.',
      price: 54, stock: 3, image_url: '/products/p2/image',
      variations: ['RN', 'P', 'M'], updated_at: now, status: true, tag: 'infantil', categoria_id: '2',
    },
    {
      id: 'p3', sku: 'MB-LIR-P15', name: 'Muda Lírio P15 rosa + cachepô de papel',
      description: 'Muda de lírio em vaso P15 com cachepô de papel e laço.',
      price: 84, stock: 22, image_url: '/products/p3/image',
      variations: ['Rosa', 'Branco'], updated_at: now, status: true, tag: 'flores', categoria_id: '4',
    },
    {
      id: 'p4', sku: 'CP-ARR-01', name: 'Cachepô de papel com laço',
      description: 'Cachepô de papel kraft com laço de fita.',
      price: 19.9, stock: 0, image_url: '/products/p4/image',
      variations: [], updated_at: now, status: false, tag: 'flores', categoria_id: '3',
    },
    {
      id: 'p5', sku: 'KT-PRE-02', name: 'Kit presente maternidade',
      description: 'Kit com manta, sapatinho e cartão personalizado.',
      price: 149, stock: 6, image_url: '/products/p5/image',
      variations: ['Rosa', 'Azul'], updated_at: now, status: true, tag: 'presentes', categoria_id: '1',
    },
    {
      id: 'p6', sku: 'CX-MAD-10', name: 'Caixa de madeira decorativa',
      description: 'Caixa de madeira pinus, 20 x 15 cm.',
      price: 42.5, stock: 41, image_url: '/products/p6/image',
      variations: [], updated_at: now, status: true, tag: 'decoracao', categoria_id: '3',
    },
  ];
  const customers = [
    { id: 'c1', name: 'Adrielli Dos Santos', phone: '+55 49 99876-5432', document: '123.456.789-00' },
    { id: 'c2', name: 'Adriele S. Santos ME', phone: '+55 49 99876-1100', document: '12.345.678/0001-90' },
    { id: 'c3', name: 'Mariana · Central Flor', phone: '+55 49 99123-4567', document: '987.654.321-00' },
  ];
  const categories = [
    { id: '1', tipo: 'pai', nome: 'Presentes', descricao: '', pai_id: '1', pai_nome: 'Presentes', empresa_id: '2', relacao_woocommerce: '79', nivel: 1, relacao_loja_virtual: '' },
    { id: '2', tipo: 'filho', nome: 'Cestas', descricao: 'Cestas', pai_id: '1', pai_nome: 'Presentes', empresa_id: '2', relacao_woocommerce: '128', nivel: 2, relacao_loja_virtual: '4' },
    { id: '3', tipo: 'pai', nome: 'Decoração', descricao: '', pai_id: '3', pai_nome: 'Decoração', empresa_id: '2', relacao_woocommerce: '80', nivel: 1, relacao_loja_virtual: '' },
    { id: '4', tipo: 'filho', nome: 'Flores', descricao: 'Flores', pai_id: '3', pai_nome: 'Decoração', empresa_id: '2', relacao_woocommerce: '129', nivel: 2, relacao_loja_virtual: '5' },
  ];
  const orders = [
    {
      id: 'ERP-88213', external_key: 'wpp-exemplo-0042', status: 'faturado',
      customer_id: 'c1', updated_at: now, total: 197.9,
      items: [{ sku: 'CV-001', quantity: 1, unit_price: 89.9, discount_percent: 0, total: 89.9 }],
    },
  ];
  return { products, customers, orders, categories };
}

// PNG 1x1 transparente: usado apenas para.testar o cache de fotos sem rede.
const TEST_IMAGE_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

module.exports = { createMockData, TEST_IMAGE_BASE64 };
