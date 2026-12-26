// Free, legal copies of scholarly papers: the work of Unpaywall. Reads a
// paper's DOI from the page, and what OpenAlex (the index behind Unpaywall,
// from the same nonprofit) says about where it can be read. Pure.

const DOI = /10\.\d{4,9}\/[^\s"'<>?#]+/;
export function cleanDoi(raw) {
  let s = String(raw ?? '');
  try {
    s = decodeURIComponent(s);
  } catch {}
  const doi = s.match(DOI)?.[0].replace(/[.,;:]+$/, '').toLowerCase() ?? '';
  // "(10.1016/x)" picks up the closing bracket; "10.1016/s0140(05)66" keeps its own.
  const tidy = doi.endsWith(')') && !doi.includes('(') ? doi.slice(0, -1) : doi;
  return tidy.length <= 200 ? tidy : '';
}

// The DOI of the paper a page is about: from the tags publishers write for
// Google Scholar. The address is used only when those tags say it's a paper,
// since a search or journal page can carry a DOI that isn't its own.
const TAGS = ['citation_doi', 'bepress_citation_doi', 'prism.doi', 'dc.identifier', 'dc.identifier.doi', 'dcterms.identifier', 'eprints.id_number'];
export function pageDoi(doc, url) {
  const metas = {};
  for (const m of doc.querySelectorAll('meta[name]')) {
    const name = m.getAttribute('name').toLowerCase();
    (metas[name] ??= []).push(m.getAttribute('content') ?? '');
  }
  for (const t of TAGS) {
    // A page can carry several identifiers of its own; the DOI is one of them.
    const doi = (metas[t] ?? []).map(cleanDoi).find(Boolean);
    if (doi) return doi;
  }
  return metas.citation_title ? cleanDoi(new URL(url).pathname) : '';
}

const VERSIONS = { publishedVersion: 'Published version', acceptedVersion: 'Accepted manuscript, after peer review', submittedVersion: 'Preprint, before peer review' };
const LICENSES = { 'cc-by': 'CC BY', 'cc-by-sa': 'CC BY-SA', 'cc-by-nc': 'CC BY-NC', 'cc-by-nd': 'CC BY-ND', 'cc-by-nc-nd': 'CC BY-NC-ND', 'cc-by-nc-sa': 'CC BY-NC-SA', cc0: 'CC0', 'public-domain': 'Public domain' };
const web = (u) => {
  try {
    return /^https?:$/.test(new URL(u).protocol) ? new URL(u).href : null;
  } catch {
    return null;
  }
};

const hostName = (url) => {
  const host = new URL(url).hostname.replace(/^www\./, '');
  return host === 'doi.org' ? 'the publisher' : host;
};
// "Zenodo (CERN European Organization for Nuclear Research)" -> "Zenodo"
const tidyName = (name) => String(name).replace(/\s+\([^)]*\)$/, '').slice(0, 80);

// OpenAlex's record, down to what a reader needs. null when no free copy.
export function freeCopyFrom(work) {
  const places = [work?.best_oa_location, ...(work?.locations ?? [])].filter((l) => l?.is_oa);
  const seen = new Set();
  const copies = [];
  for (const l of places) {
    const url = web(l.pdf_url) ?? web(l.landing_page_url);
    // PubMed itself holds abstracts, though OpenAlex can list it as free.
    if (!url || new URL(url).hostname === 'pubmed.ncbi.nlm.nih.gov') continue;
    const where = l.source?.display_name ? tidyName(l.source.display_name) : hostName(url);
    const version = VERSIONS[l.version] ?? '';
    // Repositories list every revision of one deposit; the first will do.
    if (seen.has(`${where} ${version}`)) continue;
    seen.add(`${where} ${version}`);
    copies.push({
      url,
      pdf: Boolean(web(l.pdf_url)),
      where,
      version,
      license: LICENSES[l.license] ?? '',
    });
  }
  if (!copies.length) {
    const url = work?.open_access?.is_oa ? web(work.open_access.oa_url) : null;
    if (!url) return null;
    copies.push({ url, pdf: /\.pdf($|\?)/i.test(url), where: hostName(url), version: '', license: '' });
  }
  return { ...copies[0], others: copies.slice(1, 5) };
}
