# Gaps: missing categories, viewpoints and severity stages

## Categories with no images
- fungal: Gray mold (Botrytis)
- fungal: White mold (Sclerotinia)
- fungal: Bottom rot (Rhizoctonia)
- fungal: Lettuce drop (Sclerotinia minor)
- fungal: Anthracnose
- fungal: Cercospora leaf spot
- fungal: Alternaria leaf spot
- fungal: Fusarium wilt
- fungal: Verticillium wilt
- fungal: Pythium root rot
- fungal: Phytophthora root and crown rot
- bacterial: Bacterial leaf spot
- bacterial: Bacterial soft rot
- bacterial: Bacterial head rot
- bacterial: Bacterial butt rot
- bacterial: Bacterial stem rot
- bacterial: Corky root
- viral: Lettuce mosaic virus (lab-confirmed)
- viral: Lettuce big vein
- viral: Cucumber mosaic virus
- viral: Turnip mosaic virus
- viral: Alfalfa mosaic virus
- viral: Tomato spotted wilt virus
- viral: Impatiens necrotic spot virus
- nutrient_deficiencies: Calcium deficiency
- nutrient_deficiencies: Nitrogen deficiency
- nutrient_deficiencies: Potassium deficiency
- nutrient_deficiencies: Magnesium deficiency
- nutrient_deficiencies: Iron deficiency
- nutrient_deficiencies: Phosphorus deficiency
- nutrient_deficiencies: Sulfur deficiency
- nutrient_deficiencies: Boron deficiency
- nutrient_deficiencies: Nutrient deficiency (nutrient not specified)
- physiological_disorders: Tipburn
- physiological_disorders: Heat stress
- physiological_disorders: Cold injury
- physiological_disorders: Salinity stress
- physiological_disorders: Water stress
- physiological_disorders: Sunscald
- physiological_disorders: Edema
- pest_damage: Aphid infestation
- pest_damage: Thrips damage
- pest_damage: Leaf miner damage
- pest_damage: Caterpillar damage
- pest_damage: Slug damage
- pest_damage: Spider mite damage
- pest_damage: Whitefly infestation
- pest_damage: Flea beetle damage
- pest_damage: Leafhopper damage
- physical_damage: Physical or mechanical damage

## Categories with too few images to train (< 40)
- none

## Viewpoints
The sources do not label camera angle. A viewpoint is only counted when a file or folder name says it.

| Viewpoint | Images |
|---|---:|
| macro | 2 |
| top | 1 |
| unknown | 5346 |
| whole_plant | 1 |

## Severity stages
No source labels severity. Counted only when a name says early / moderate / severe.

| Severity | Images |
|---|---:|
| early | 197 |
| severe | 1 |
| unknown | 5152 |

## What to collect next

Use the rover's own camera (Pi Camera Module V2, mast height, 45° tilt, greenhouse lighting) so training images look like what the rover sees.
For every class above with no or too few images, and for each class that is trained, capture:
- top view of the head, side/angled view, and the underside of an affected leaf (downy mildew, aphids and whiteflies show there);
- a macro close-up of the lesion, and the whole plant;
- stem/crown and roots for rot and root diseases (hydroponics makes roots visible);
- early, moderate and severe stages, and healthy plants of the same variety under the same light.
Label a photo with a specific disease only when it is confirmed (extension service, lab test or expert); otherwise use the broad class.
