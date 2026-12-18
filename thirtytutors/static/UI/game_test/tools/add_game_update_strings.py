"""Adds the four messages of the game-world download to every locale file.

Run it without arguments (VS Code Run button). Each message is inserted right after the message it follows in the
other update texts, so the key order stays the same in every language. A message that already exists is left alone,
so running it twice changes nothing. Afterwards run `python -m pytest tests/test_i18n.py`.

  update.part_game            part of the "Available: ..." list of the update bell
  update.step_download_game   label of the download step while it runs
  update.step_game_done       label of the download step when it is done
  settings.update_game        row label in Settings > Updates
"""

import json
import sys
from pathlib import Path

LOCALES_DIR = Path(__file__).resolve().parents[2] / "locales"

# (new key, key it is inserted after)
KEYS = (
    ("update.part_game", "update.part_assets"),
    ("update.step_download_game", "update.step_download_assets"),
    ("update.step_game_done", "update.step_download_marketing"),
    ("settings.update_game", "settings.update_assets"),
)

# language code -> (part_game, step_download_game, step_game_done, update_game)
TEXTS = {
    "en": ("updated game world files", "Downloading game world files...", "Game world files updated", "Game world files"),
    "af": ("opgedateerde speletjiewêreld-lêers", "Laai speletjiewêreld-lêers af...", "Speletjiewêreld-lêers opgedateer", "Speletjiewêreld-lêers"),
    "ar": ("ملفات عالم اللعبة المحدّثة", "جارٍ تنزيل ملفات عالم اللعبة...", "تم تحديث ملفات عالم اللعبة", "ملفات عالم اللعبة"),
    "be": ("абноўленыя файлы свету гульні", "Спампоўка файлаў свету гульні...", "Файлы свету гульні абноўлены", "Файлы свету гульні"),
    "bg": ("обновени файлове на света на играта", "Изтегляне на файловете на света на играта...", "Файловете на света на играта са обновени", "Файлове на света на играта"),
    "bn": ("আপডেট করা গেম জগতের ফাইল", "গেম জগতের ফাইল ডাউনলোড হচ্ছে...", "গেম জগতের ফাইল আপডেট হয়েছে", "গেম জগতের ফাইল"),
    "bs": ("ažurirane datoteke svijeta igre", "Preuzimanje datoteka svijeta igre...", "Datoteke svijeta igre su ažurirane", "Datoteke svijeta igre"),
    "ca": ("fitxers actualitzats del món del joc", "S'estan baixant els fitxers del món del joc...", "Fitxers del món del joc actualitzats", "Fitxers del món del joc"),
    "cs": ("aktualizované soubory herního světa", "Stahování souborů herního světa...", "Soubory herního světa aktualizovány", "Soubory herního světa"),
    "cy": ("ffeiliau byd y gêm wedi'u diweddaru", "Yn lawrlwytho ffeiliau byd y gêm...", "Ffeiliau byd y gêm wedi'u diweddaru", "Ffeiliau byd y gêm"),
    "da": ("opdaterede filer til spilverdenen", "Henter filer til spilverdenen...", "Filer til spilverdenen opdateret", "Filer til spilverdenen"),
    "de": ("aktualisierte Dateien der Spielwelt", "Dateien der Spielwelt werden heruntergeladen...", "Dateien der Spielwelt aktualisiert", "Dateien der Spielwelt"),
    "el": ("ενημερωμένα αρχεία του κόσμου του παιχνιδιού", "Λήψη αρχείων του κόσμου του παιχνιδιού...", "Τα αρχεία του κόσμου του παιχνιδιού ενημερώθηκαν", "Αρχεία του κόσμου του παιχνιδιού"),
    "es": ("archivos actualizados del mundo del juego", "Descargando archivos del mundo del juego...", "Archivos del mundo del juego actualizados", "Archivos del mundo del juego"),
    "et": ("mängumaailma uuendatud failid", "Mängumaailma failide allalaadimine...", "Mängumaailma failid on uuendatud", "Mängumaailma failid"),
    "eu": ("jolasaren munduko fitxategi eguneratuak", "Jolasaren munduko fitxategiak deskargatzen...", "Jolasaren munduko fitxategiak eguneratu dira", "Jolasaren munduko fitxategiak"),
    "fa": ("فایل‌های به‌روزشدهٔ دنیای بازی", "در حال دانلود فایل‌های دنیای بازی...", "فایل‌های دنیای بازی به‌روز شد", "فایل‌های دنیای بازی"),
    "fi": ("päivitetyt pelimaailman tiedostot", "Ladataan pelimaailman tiedostoja...", "Pelimaailman tiedostot päivitetty", "Pelimaailman tiedostot"),
    "fil": ("na-update na file ng game world", "Dina-download ang mga file ng game world...", "Na-update na ang mga file ng game world", "Mga file ng game world"),
    "fr": ("fichiers mis à jour du monde du jeu", "Téléchargement des fichiers du monde du jeu...", "Fichiers du monde du jeu mis à jour", "Fichiers du monde du jeu"),
    "gl": ("ficheiros actualizados do mundo do xogo", "Descargando os ficheiros do mundo do xogo...", "Ficheiros do mundo do xogo actualizados", "Ficheiros do mundo do xogo"),
    "gu": ("અપડેટ કરેલી ગેમ વર્લ્ડ ફાઇલો", "ગેમ વર્લ્ડ ફાઇલો ડાઉનલોડ થઈ રહી છે...", "ગેમ વર્લ્ડ ફાઇલો અપડેટ થઈ", "ગેમ વર્લ્ડ ફાઇલો"),
    "hi": ("अपडेट की गई गेम वर्ल्ड फ़ाइलें", "गेम वर्ल्ड फ़ाइलें डाउनलोड हो रही हैं...", "गेम वर्ल्ड फ़ाइलें अपडेट हो गईं", "गेम वर्ल्ड फ़ाइलें"),
    "hr": ("ažurirane datoteke svijeta igre", "Preuzimanje datoteka svijeta igre...", "Datoteke svijeta igre ažurirane", "Datoteke svijeta igre"),
    "hu": ("frissített játékvilág-fájlok", "Játékvilág-fájlok letöltése...", "A játékvilág fájljai frissítve", "Játékvilág-fájlok"),
    "id": ("file dunia game yang diperbarui", "Mengunduh file dunia game...", "File dunia game diperbarui", "File dunia game"),
    "is": ("uppfærðar skrár leikjaheimsins", "Sæki skrár leikjaheimsins...", "Skrár leikjaheimsins uppfærðar", "Skrár leikjaheimsins"),
    "it": ("file aggiornati del mondo di gioco", "Download dei file del mondo di gioco...", "File del mondo di gioco aggiornati", "File del mondo di gioco"),
    "ja": ("更新されたゲームワールドのファイル", "ゲームワールドのファイルをダウンロード中...", "ゲームワールドのファイルを更新しました", "ゲームワールドのファイル"),
    "km": ("ឯកសារពិភពហ្គេមដែលបានធ្វើបច្ចុប្បន្នភាព", "កំពុងទាញយកឯកសារពិភពហ្គេម...", "បានធ្វើបច្ចុប្បន្នភាពឯកសារពិភពហ្គេម", "ឯកសារពិភពហ្គេម"),
    "kn": ("ನವೀಕರಿಸಿದ ಗೇಮ್ ವರ್ಲ್ಡ್ ಫೈಲ್‌ಗಳು", "ಗೇಮ್ ವರ್ಲ್ಡ್ ಫೈಲ್‌ಗಳನ್ನು ಡೌನ್‌ಲೋಡ್ ಮಾಡಲಾಗುತ್ತಿದೆ...", "ಗೇಮ್ ವರ್ಲ್ಡ್ ಫೈಲ್‌ಗಳನ್ನು ನವೀಕರಿಸಲಾಗಿದೆ", "ಗೇಮ್ ವರ್ಲ್ಡ್ ಫೈಲ್‌ಗಳು"),
    "ko": ("업데이트된 게임 월드 파일", "게임 월드 파일 다운로드 중...", "게임 월드 파일 업데이트 완료", "게임 월드 파일"),
    "lo": ("ໄຟລ໌ໂລກເກມທີ່ອັບເດດແລ້ວ", "ກຳລັງດາວໂຫຼດໄຟລ໌ໂລກເກມ...", "ອັບເດດໄຟລ໌ໂລກເກມແລ້ວ", "ໄຟລ໌ໂລກເກມ"),
    "lt": ("atnaujinti žaidimo pasaulio failai", "Atsisiunčiami žaidimo pasaulio failai...", "Žaidimo pasaulio failai atnaujinti", "Žaidimo pasaulio failai"),
    "lv": ("atjauninātie spēles pasaules faili", "Tiek lejupielādēti spēles pasaules faili...", "Spēles pasaules faili atjaunināti", "Spēles pasaules faili"),
    "mk": ("ажурирани датотеки на светот на играта", "Преземање датотеки на светот на играта...", "Датотеките на светот на играта се ажурирани", "Датотеки на светот на играта"),
    "ml": ("അപ്‌ഡേറ്റ് ചെയ്ത ഗെയിം വേൾഡ് ഫയലുകൾ", "ഗെയിം വേൾഡ് ഫയലുകൾ ഡൗൺലോഡ് ചെയ്യുന്നു...", "ഗെയിം വേൾഡ് ഫയലുകൾ അപ്‌ഡേറ്റ് ചെയ്തു", "ഗെയിം വേൾഡ് ഫയലുകൾ"),
    "mr": ("अपडेट केलेल्या गेम वर्ल्ड फाइल्स", "गेम वर्ल्ड फाइल्स डाउनलोड होत आहेत...", "गेम वर्ल्ड फाइल्स अपडेट झाल्या", "गेम वर्ल्ड फाइल्स"),
    "ms": ("fail dunia permainan yang dikemas kini", "Memuat turun fail dunia permainan...", "Fail dunia permainan dikemas kini", "Fail dunia permainan"),
    "mt": ("fajls aġġornati tad-dinja tal-logħba", "Qed jitniżżlu l-fajls tad-dinja tal-logħba...", "Il-fajls tad-dinja tal-logħba ġew aġġornati", "Fajls tad-dinja tal-logħba"),
    "my": ("အပ်ဒိတ်လုပ်ထားသော ဂိမ်းကမ္ဘာဖိုင်များ", "ဂိမ်းကမ္ဘာဖိုင်များ ဒေါင်းလုဒ်လုပ်နေသည်...", "ဂိမ်းကမ္ဘာဖိုင်များ အပ်ဒိတ်လုပ်ပြီးပါပြီ", "ဂိမ်းကမ္ဘာဖိုင်များ"),
    "nb": ("oppdaterte filer for spillverdenen", "Laster ned filer for spillverdenen...", "Filer for spillverdenen oppdatert", "Filer for spillverdenen"),
    "ne": ("अपडेट गरिएका गेम वर्ल्ड फाइलहरू", "गेम वर्ल्ड फाइलहरू डाउनलोड हुँदैछन्...", "गेम वर्ल्ड फाइलहरू अपडेट भए", "गेम वर्ल्ड फाइलहरू"),
    "nl": ("bijgewerkte bestanden van de spelwereld", "Bestanden van de spelwereld downloaden...", "Bestanden van de spelwereld bijgewerkt", "Bestanden van de spelwereld"),
    "pa": ("ਅੱਪਡੇਟ ਕੀਤੀਆਂ ਗੇਮ ਵਰਲਡ ਫ਼ਾਈਲਾਂ", "ਗੇਮ ਵਰਲਡ ਫ਼ਾਈਲਾਂ ਡਾਊਨਲੋਡ ਹੋ ਰਹੀਆਂ ਹਨ...", "ਗੇਮ ਵਰਲਡ ਫ਼ਾਈਲਾਂ ਅੱਪਡੇਟ ਹੋ ਗਈਆਂ", "ਗੇਮ ਵਰਲਡ ਫ਼ਾਈਲਾਂ"),
    "pl": ("zaktualizowane pliki świata gry", "Pobieranie plików świata gry...", "Pliki świata gry zaktualizowane", "Pliki świata gry"),
    "ps": ("د لوبې د نړۍ تازه شوې دوتنې", "د لوبې د نړۍ دوتنې ډاونلوډېږي...", "د لوبې د نړۍ دوتنې تازه شوې", "د لوبې د نړۍ دوتنې"),
    "pt-BR": ("arquivos atualizados do mundo do jogo", "Baixando arquivos do mundo do jogo...", "Arquivos do mundo do jogo atualizados", "Arquivos do mundo do jogo"),
    "ro": ("fișiere actualizate ale lumii jocului", "Se descarcă fișierele lumii jocului...", "Fișierele lumii jocului au fost actualizate", "Fișierele lumii jocului"),
    "ru": ("обновлённые файлы игрового мира", "Загрузка файлов игрового мира...", "Файлы игрового мира обновлены", "Файлы игрового мира"),
    "si": ("යාවත්කාලීන කළ ක්‍රීඩා ලෝකයේ ගොනු", "ක්‍රීඩා ලෝකයේ ගොනු බාගත කරමින්...", "ක්‍රීඩා ලෝකයේ ගොනු යාවත්කාලීන කළා", "ක්‍රීඩා ලෝකයේ ගොනු"),
    "sk": ("aktualizované súbory herného sveta", "Sťahovanie súborov herného sveta...", "Súbory herného sveta aktualizované", "Súbory herného sveta"),
    "sl": ("posodobljene datoteke igralnega sveta", "Prenašanje datotek igralnega sveta...", "Datoteke igralnega sveta so posodobljene", "Datoteke igralnega sveta"),
    "sq": ("skedarë të përditësuar të botës së lojës", "Duke shkarkuar skedarët e botës së lojës...", "Skedarët e botës së lojës u përditësuan", "Skedarët e botës së lojës"),
    "sr": ("ažurirane datoteke sveta igre", "Preuzimanje datoteka sveta igre...", "Datoteke sveta igre su ažurirane", "Datoteke sveta igre"),
    "sv": ("uppdaterade filer för spelvärlden", "Laddar ned filer för spelvärlden...", "Filer för spelvärlden uppdaterade", "Filer för spelvärlden"),
    "sw": ("faili zilizosasishwa za ulimwengu wa mchezo", "Inapakua faili za ulimwengu wa mchezo...", "Faili za ulimwengu wa mchezo zimesasishwa", "Faili za ulimwengu wa mchezo"),
    "ta": ("புதுப்பிக்கப்பட்ட கேம் வேர்ல்ட் கோப்புகள்", "கேம் வேர்ல்ட் கோப்புகள் பதிவிறக்கப்படுகின்றன...", "கேம் வேர்ல்ட் கோப்புகள் புதுப்பிக்கப்பட்டன", "கேம் வேர்ல்ட் கோப்புகள்"),
    "te": ("నవీకరించిన గేమ్ వరల్డ్ ఫైళ్లు", "గేమ్ వరల్డ్ ఫైళ్లను డౌన్‌లోడ్ చేస్తోంది...", "గేమ్ వరల్డ్ ఫైళ్లు నవీకరించబడ్డాయి", "గేమ్ వరల్డ్ ఫైళ్లు"),
    "th": ("ไฟล์โลกเกมที่อัปเดตแล้ว", "กำลังดาวน์โหลดไฟล์โลกเกม...", "อัปเดตไฟล์โลกเกมแล้ว", "ไฟล์โลกเกม"),
    "tr": ("güncellenmiş oyun dünyası dosyaları", "Oyun dünyası dosyaları indiriliyor...", "Oyun dünyası dosyaları güncellendi", "Oyun dünyası dosyaları"),
    "uk": ("оновлені файли ігрового світу", "Завантаження файлів ігрового світу...", "Файли ігрового світу оновлено", "Файли ігрового світу"),
    "ur": ("گیم ورلڈ کی اپ ڈیٹ شدہ فائلیں", "گیم ورلڈ کی فائلیں ڈاؤن لوڈ ہو رہی ہیں...", "گیم ورلڈ کی فائلیں اپ ڈیٹ ہو گئیں", "گیم ورلڈ کی فائلیں"),
    "vi": ("tệp thế giới trò chơi đã cập nhật", "Đang tải xuống tệp thế giới trò chơi...", "Đã cập nhật tệp thế giới trò chơi", "Tệp thế giới trò chơi"),
    "zh-Hans": ("已更新的游戏世界文件", "正在下载游戏世界文件...", "游戏世界文件已更新", "游戏世界文件"),
    "zh-Hant": ("已更新的遊戲世界檔案", "正在下載遊戲世界檔案...", "遊戲世界檔案已更新", "遊戲世界檔案"),
}


def add_keys(messages, texts):
    """The messages with the new keys inserted after their anchors; returns the new dict and how many were added."""
    added = 0
    for (key, anchor), text in zip(KEYS, texts):
        if key in messages:
            continue
        if anchor not in messages:
            raise RuntimeError(f"{anchor} is missing, cannot place {key}")
        rebuilt = {}
        for existing_key, value in messages.items():
            rebuilt[existing_key] = value
            if existing_key == anchor:
                rebuilt[key] = text
        messages = rebuilt
        added += 1
    return messages, added


def main():
    locales_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else LOCALES_DIR
    codes = {entry["code"] for entry in json.loads((locales_dir / "languages.json").read_text(encoding="utf-8"))}
    if codes != set(TEXTS):
        raise RuntimeError(f"languages differ: missing {sorted(codes - set(TEXTS))}, extra {sorted(set(TEXTS) - codes)}")
    changed = 0
    for code in sorted(codes):
        path = locales_dir / f"{code}.json"
        messages = json.loads(path.read_text(encoding="utf-8"))
        messages, added = add_keys(messages, TEXTS[code])
        if added:
            path.write_text(json.dumps(messages, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
            changed += 1
    print(f"{changed} of {len(codes)} locale files changed")


if __name__ == "__main__":
    main()
