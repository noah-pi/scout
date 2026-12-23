import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanDoi, freeCopyFrom } from '../src/shared/papers.js';
import { fromImgres, isImageSearch, isOutside, isThumb, pairsIn } from '../src/shared/images.js';
import { cleanEveryday } from '../src/shared/everyday.js';

test('a DOI is read from the ways pages write it', () => {
  assert.equal(cleanDoi('doi:10.7717/peerj.4375'), '10.7717/peerj.4375');
  assert.equal(cleanDoi('https://doi.org/10.1038/NATURE12373.'), '10.1038/nature12373');
  assert.equal(cleanDoi('10.1016/S0140-6736(05)66735-1'), '10.1016/s0140-6736(05)66735-1');
  assert.equal(cleanDoi('(10.1000/xyz)'), '10.1000/xyz');
  assert.equal(cleanDoi('/doi/10.1080%2F01621459.2020.1762613'), '10.1080/01621459.2020.1762613');
  assert.equal(cleanDoi('PMC4128931'), '');
  assert.equal(cleanDoi(undefined), '');
});

test('the best free copy, what version it is, and the others', () => {
  const loc = (o) => ({ is_oa: true, landing_page_url: 'https://j.example/a', pdf_url: null, source: { display_name: 'A Journal' }, version: 'publishedVersion', license: 'cc-by', ...o });
  const arxiv = loc({ landing_page_url: 'https://arxiv.org/abs/1', pdf_url: 'https://arxiv.org/pdf/1', source: { display_name: 'arXiv' }, version: 'submittedVersion', license: null });
  const best = freeCopyFrom({ best_oa_location: loc({ pdf_url: 'https://j.example/a.pdf' }), locations: [loc({ pdf_url: 'https://j.example/a.pdf' }), arxiv, loc({ is_oa: false, landing_page_url: 'https://paid.example' })] });
  assert.deepEqual([best.url, best.pdf, best.where, best.version, best.license], ['https://j.example/a.pdf', true, 'A Journal', 'Published version', 'CC BY']);
  assert.deepEqual(best.others.map((o) => [o.where, o.version]), [['arXiv', 'Preprint, before peer review']]);
  assert.equal(freeCopyFrom({ best_oa_location: null, locations: [loc({ is_oa: false })], open_access: { is_oa: false, oa_url: null } }), null);
  assert.equal(freeCopyFrom({ best_oa_location: loc({ landing_page_url: 'javascript:alert(1)' }), locations: [] }), null);
  const many = freeCopyFrom({ best_oa_location: arxiv, locations: [loc({ landing_page_url: 'https://pubmed.ncbi.nlm.nih.gov/1' }), loc({ landing_page_url: 'https://z.example/1', source: { display_name: 'Zenodo (CERN)' }, version: null }), loc({ landing_page_url: 'https://z.example/2', source: { display_name: 'Zenodo (CERN)' }, version: null }), loc({ landing_page_url: 'https://doi.org/10.1/x', source: null })] });
  assert.deepEqual(many.others.map((o) => [o.where, o.url]), [['Zenodo', 'https://z.example/1'], ['the publisher', 'https://doi.org/10.1/x']], 'no abstracts, no repeats');
  assert.equal(freeCopyFrom({ open_access: { is_oa: true, oa_url: 'https://www.uni.example/x.pdf' } }).where, 'uni.example');
});

test('Google Images: which page, which picture, which address', () => {
  assert.ok(isImageSearch('https://www.google.com/search?q=x&udm=2'));
  assert.ok(isImageSearch('https://www.google.com/search?q=x&tbm=isch'));
  assert.ok(!isImageSearch('https://www.google.com/search?q=x'));
  assert.ok(isOutside('https://site.example/page'));
  assert.ok(!isOutside('https://www.google.co.uk/imgres?x=1') && !isOutside('javascript:void(0)'));
  assert.ok(isThumb('https://encrypted-tbn0.gstatic.com/images?q=tbn:1') && isThumb('data:image/gif;base64,x') && !isThumb('https://site.example/a.jpg'));
  assert.deepEqual(fromImgres('/imgres?imgurl=https%3A%2F%2Fsite.example%2Fa.jpg%3Fw%3D1&imgrefurl=https%3A%2F%2Fsite.example%2Fpage&w=4000&h=3000', 'https://www.google.com/search'), { url: 'https://site.example/a.jpg?w=1', page: 'https://site.example/page', width: 4000, height: 3000 });
  assert.equal(fromImgres('/imgres?imgurl=javascript:alert(1)', 'https://www.google.com/'), null);
  const pairs = pairsIn('x=[0,["https://encrypted-tbn0.gstatic.com/images?q\\u003dtbn:AA",168,300],["https://site.example/b.jpg?x\\u003d1",900,1600],0]');
  assert.deepEqual(pairs.get('https://encrypted-tbn0.gstatic.com/images?q=tbn:AA'), { url: 'https://site.example/b.jpg?x=1', width: 1600, height: 900 });
});

test('View image starts on; looking papers up unasked starts off', () => {
  assert.equal(cleanEveryday().viewImage, true);
  assert.equal(cleanEveryday().paperAuto, false);
  assert.equal(cleanEveryday({ viewImage: false, paperAuto: true }).viewImage, false);
});
