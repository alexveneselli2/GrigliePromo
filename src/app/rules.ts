// Business rules of the grid that are not in the Mosaic model yet (docs/mosaic-contract.md, "Da decidere con Dimar").
// From the legacy app (legacy/src/data/reparti.js): which space departments of the space plan belong to each
// merchandise department. Copertina and Pag. belong to none; 95 and 99 have no space.
export const REPARTO_TO_SPAZI: Record<string, string[]> = {
  "01": ["Drogheria", "Murale"],
  "02": ["Bevande"],
  "03": ["B.co Salumi", "B.co Gastronomia", "B.co Formaggi", "B.co Panetteria"],
  "04": ["Surgelati"],
  "05": ["Cura Casa"],
  "06": ["Cura Persona"],
  "07": ["Pet Care"],
  "08": ["B.co Ortofrutta"],
  "09": ["Pluricategoria"],
  "86": ["B.co Pesce"],
  "87": ["Iniziative Speciali"],
  "88": ["B.co Carne"],
  "89": ["B.co Pesce"],
  "90": ["No Food"],
  "91": ["No Food"],
  "92": ["No Food"],
  "93": ["No Food"],
  "95": [],
  "99": [],
};
