# Psací stroj

Rozšíření pro Chrome, které postupně napíše vložený text do textového pole během zvolené doby (třeba 2 hodin).

- Píše rychle a volný čas rozloží hlavně do pauz mezi větami. Nejdelší pauza je vždy po odstavci, po čárkách a mezi slovy jen krátce. Uprostřed slova se nikdy nezastaví.
- Rychlost vybíráš jako Pomalu / Středně / Rychle / Ultra (průměrně asi 27 / 42 / 63 / 88 slov za minutu) a v okně rozšíření hned vidíš ukázku, jak bude psát. Rychlost se pořád mění jako u člověka: některé věty jdou rychle, jiné pomalu, a i uprostřed věty občas zrychlí nebo zpomalí. Občas si mezi větami dá delší přestávku (asi u každé sedmé věty).
- Do pole Text můžeš vložit text i s formátováním (z Google Docs, Wordu, webu). Nadpisy, tučné, kurzíva a odrážky se hned ukážou a stejně se pak napíšou. Text z PDF formátování ztrácí, oprav ho lištou nad polem (H1, H2, H3, Text, odrážky, B, I).
- Občas udělá překlep (vedlejší klávesa, zapomenutá čárka/háček, prohozená, zdvojená nebo vynechaná písmena), napíše ještě pár znaků, všimne si, smaže a opraví.
- Funguje v běžných polích, v Gmailu i v Google Docs.

## Google Docs

Když je otevřený dokument v Google Docs, objeví se v okně rozšíření sekce **Google Docs**:

- **Formátování z Markdownu:** `# nadpis` (až `######`), `**tučně**`, `*kurzíva*`, `- seznam` a `1. číslovaný seznam` se v dokumentu napíšou jako opravdové styly přes klávesové zkratky Docs. Za nadpisem a mezi položkami seznamu se čeká jen krátce, dlouhá pauza zůstává pro skutečné odstavce.
- **Vždy psát na konec dokumentu:** před začátkem a po každém delším čekání přeskočí kurzor na konec dokumentu.

Navíc:

- Text se nikdy nezapíše do názvu dokumentu ani do komentáře: když je kurzor tam, psaní se pozastaví.
- Když jsi offline, psaní se pozastaví, aby se nehromadil neuložený text.
- Během psaní (i během pauz) se počítač neuspí, obrazovka nezhasne a nespustí se spořič ani zamčená obrazovka. Po pauze nebo dopsání se vše vrátí do normálu. Zavřené víko počítač uspí pořád; po probuzení psaní plynule pokračuje.

## Instalace

1. Stáhni si rozšíření: na https://github.com/rehorektomas1/psaci-stroj klikni na zelené **Code** → **Download ZIP** a ZIP rozbal (složku si dej někam, kde zůstane, třeba do Dokumentů).
2. Otevři `chrome://extensions`.
3. Vpravo nahoře zapni **Režim pro vývojáře**.
4. Klikni na **Načíst rozbalené** a vyber rozbalenou složku.
5. Připni si ikonu (dílek puzzle → špendlík).

## Aktualizace

Když vyjde nová verze, okno rozšíření nahoře ukáže „Nová verze … – jak aktualizovat“.

1. Stáhni znovu ZIP (Code → Download ZIP) a rozbal ho.
2. Obsahem nové složky **přepiš** soubory ve staré složce (tu, kterou máš načtenou v Chrome).
3. V `chrome://extensions` klikni u Psacího stroje na šipku ↻ a obnov záložku s dokumentem.

Nastavení zůstane uložené.

## Použití

1. Otevři stránku s polem, kam se má psát (např. Google Docs).
2. Klikni na ikonu, vlož text a vyber, jak dlouho má psaní trvat (30 min, 1 h, 2 h, 3 h nebo vlastní čas). Vyber rychlost (Pomalu, Středně, Rychle, Ultra) – ukázka pod tlačítky ji hned předvede. Pod tím uvidíš náhled: kdy se bude psát, kdy pauzy a kdy bude hotovo. Překlepy a odpočet jsou v **Další nastavení**.
3. Dej **Spustit**.
4. Během odpočtu klikni do pole na místo, kam se má psát.
5. Nahoře se objeví lišta „Psací stroj ladí tento prohlížeč“ – nezavírej ji, jinak se psaní pozastaví.

Během psaní je vpravo dole na stránce panel: co se právě děje, kolik je napsáno, kdy bude konec a kdy začne další odstavec. Má tlačítka Pauza / Pokračovat a křížkem ho schováš.

Pauza / pokračování: tlačítko v okně rozšíření nebo zkratka ⌥⇧P (změníš v `chrome://extensions/shortcuts`).
Když klikneš mimo textové pole, psaní se samo pozastaví, aby neťukalo do stránky.
Během psaní do pole sám nepiš – opravy překlepů mažou Backspacem.
