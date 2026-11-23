// Reference test of the validated prototype (services/addressParser.test.ts), unchanged except paths and runner.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { isPlaceName, parseStructuredAddress, placeMatches, streetMatches } from './addressParser.js';

test('adresse registre standard', () => {
  const p = parseStructuredAddress('CASA ANFA ,CASABLANCA SIDI BELYOUT ,Quartier Gauthier ,Rue Taha Houcine ,Numéro 12');
  assert.deepEqual(p, { houseNumber: '12', street: 'Rue Taha Houcine', streetAlt: null, district: 'Quartier Gauthier', arrondissement: 'SIDI BELYOUT', extra: null, commune: 'CASABLANCA SIDI BELYOUT', city: 'Casablanca' });
});

test('codes et double nom de voie', () => {
  const p = parseStructuredAddress('Province CASA EL FIDA DERB SOLTANE ,CASABLANCA EL FIDA ,Derb Korea 00008 - Derb Korea ,Boulevard Abou Chouaib Doukali 0067 - Boulevard Mohamed 6 ,');
  assert.equal(p?.district, 'Derb Korea');
  assert.equal(p?.street, 'Boulevard Abou Chouaib Doukali');
  assert.equal(p?.streetAlt, 'Boulevard Mohamed 6');
  assert.equal(p?.houseNumber, null);
});

test('numéros atypiques', () => {
  const n = (x: string) => parseStructuredAddress(`CASA ANFA ,CASABLANCA X ,Q ,Rue A ,Numéro ${x}`);
  assert.equal(n('05')?.houseNumber, '5');
  assert.equal(n('NR 28')?.houseNumber, '28');
  assert.equal(n('273ET2AP3')?.houseNumber, '273');
  assert.equal(n('rue21n89')?.houseNumber, null);
  assert.equal(n('Immeuble B Living')?.extra, 'Immeuble B Living');
});

test('autres villes et compléments étage / porte', () => {
  const p = parseStructuredAddress('BENI MELLAL ,BENI MELLAL ,ATLAS ,Lotissement 11 Janvier ,Porte 32');
  assert.equal(p?.city, 'Beni Mellal');
  assert.equal(p?.houseNumber, null);
  assert.equal(parseStructuredAddress('MOHAMMEDIA ,MOHAMMEDIA ,Essalama ,Imm C ,Etage 2')?.city, 'Mohammedia');
  const q = parseStructuredAddress('CASA EL FIDA DERB SOLTANE ,CASABLANCA MERS SULTAN ,Quartier Mers Sultan Sud ,Rue Rome ,Numéro 26 Etage 3 Porte 11');
  assert.equal(q?.houseNumber, '26');
  assert.equal(q?.city, 'Casablanca');
});

test('ancien nom de rue « Ex » et lieux nommés', () => {
  const p = parseStructuredAddress('CASA ANFA ,CASABLANCA EL MAARIF ,Cité Plateau ,Rue Mohamed Bahi Ex C.Laurin ,Numéro 10 Etage 5 Porte 10');
  assert.equal(p?.street, 'Rue Mohamed Bahi');
  assert.equal(p?.streetAlt, 'Rue C.Laurin');
  assert.equal(p?.houseNumber, '10');
  assert.ok(isPlaceName('Lotissement Halioua'));
  assert.ok(isPlaceName('Residence Anfa Living 2'));
  assert.ok(isPlaceName('GH Iris'));
  assert.ok(!isPlaceName('Rue Rome'));
  assert.ok(!placeMatches('Residence Anfa Living', 'résidence Anfa, Boulevard Yacoub El Mansour, Casablanca'));
  assert.ok(placeMatches('Residence Anfa Living 2', 'Anfa Living 2, Casablanca'));
  assert.ok(placeMatches('Lotissement Halioua', 'Lotissement Halioua, Aïn Sebaâ, Casablanca'));
  assert.ok(!placeMatches('Lotissement Halioua', 'Rue du Lotissement, Casablanca'));
});

test('voie inconnue et texte libre', () => {
  assert.equal(parseStructuredAddress('CASA AIN CHOK HAY HASSANI ,CASABLANCA AIN CHOK ,Hay Haddaouia 1 ,Voie Inconnue ,Numéro 3')?.street, null);
  assert.equal(parseStructuredAddress('12 rue Ibnou Mounir, Maarif'), null);
});

test('correspondance des voies', () => {
  assert.ok(streetMatches('Rue Taha Houcine', 'Rue Taha Houcine زنقة طه حسين'));
  assert.ok(streetMatches('Boulevard Mohamed 6', 'Boulevard Mohammed VI'));
  assert.ok(!streetMatches('Boulevard Mohamed 6', 'Boulevard Mohammed V'));
  assert.ok(streetMatches('Rue Ibnou Khalikane', 'Rue Ibn Khalikan'));
  assert.ok(!streetMatches('Rue Ibnou Khalikane', 'Rue 70'));
  assert.ok(!streetMatches('Rue 72', 'Rue 82'));
  assert.ok(streetMatches('Rue 72', 'Rue 72'));
  assert.ok(!streetMatches('Douar Bradaa', 'Douar Beyadat El Jir, Tanakoub, Maroc'), 'mot générique seul');
  assert.ok(streetMatches('Douar Bradaa', 'Douar Bradaa, Mohammedia'));
});
