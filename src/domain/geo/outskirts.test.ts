import { describe, expect, it } from 'vitest';
import { labelNamesCity, outskirtsOf, parseStructuredAddress } from './addressParser';

describe('adresses de Mohammedia et des environs (jamais placées à Casablanca)', () => {
  it('une ville ajoutée après le bloc IAM est ignorée', () => {
    const p = parseStructuredAddress('MOHAMMEDIA , MOHAMMEDIA , Residence Riad Assalam , Riad Assalam ,Numéro 23, Mohammedia');
    expect(p?.city).toBe('Mohammedia');
    expect(p?.houseNumber).toBe('23');
    expect(parseStructuredAddress('BENSLIMANE ,BNI YAKHLEF ,Residence Diar Kanza ,GH3 ,, BNI YAKHLEF')?.city).toBe('Bni Yakhlef');
    // Une autre ville à la fin n'est pas « une répétition » : l'adresse n'est pas lue comme IAM
    expect(parseStructuredAddress('MOHAMMEDIA ,MOHAMMEDIA ,Colline ,Boulevard Accra ,Numéro 169, Rabat')).toBeNull();
  });
  it('la ville à chercher est celle de la commune, même dans la préfecture de Casablanca', () => {
    expect(parseStructuredAddress('CASA ,CASABLANCA AIN HARROUDA ,Lotissement X ,Rue 5 ,Numéro 12')?.city).toBe('Ain Harrouda');
    expect(parseStructuredAddress('BENSLIMANE ,EL MANSOURIA ,Pont Blondin ,Voie inconnue ,Numéro Res Bevel')?.city).toBe('El Mansouria');
    expect(parseStructuredAddress('CASA ANFA ,CASABLANCA SIDI BELYOUT ,Quartier Gauthier ,Rue Taha Houcine ,Numéro 12')?.city).toBe('Casablanca');
  });
  it('la localité est reconnue dans un texte libre, la commune avant la province', () => {
    expect(outskirtsOf('BENSLIMANE ,BNI YAKHLEF ,Residence Diar Kanza')?.city).toBe('Bni Yakhlef');
    expect(outskirtsOf('Résidence Riad Assalam Mohammédia')?.city).toBe('Mohammedia');
    expect(outskirtsOf('Rue Taha Houcine, Casablanca')).toBeNull();
  });
  it('un résultat à Casablanca n’est pas à Mohammedia ; les orthographes du géocodeur sont acceptées', () => {
    expect(labelNamesCity('23 Rue 63, 20552 Casablanca, Maroc', 'Mohammedia')).toBe(false);
    expect(labelNamesCity('Résidence Assalam, Boulevard Youssef Ibn Tachafine, 20302 Casablanca, Maroc', 'El Mansouria')).toBe(false);
    expect(labelNamesCity('Boulevard Accra, Mohammédia, Maroc', 'Mohammedia')).toBe(true);
    expect(labelNamesCity('Mohammadia, Casablanca-Settat, Maroc', 'Mohammedia')).toBe(true);
    expect(labelNamesCity('Lotissement Al Fath, Beni Yakhlef, Maroc', 'Bni Yakhlef')).toBe(true);
  });
});
