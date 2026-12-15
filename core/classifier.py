import re
from core.database import get_custom_rules

DEFAULT_PRODUCTIVE_CATEGORIES = [
    "Programming",
    "Education",
    "Science",
    "Technology",
    "Research",
    "Productivity",
    "Creative Work",
]

APP_CATEGORIES = {
    "code.exe": "Programming",
    "cursor.exe": "Programming",
    "pycharm64.exe": "Programming",
    "idea64.exe": "Programming",
    "devenv.exe": "Programming",
    "windowsterminal.exe": "Programming",
    "powershell.exe": "Programming",
    "pwsh.exe": "Programming",
    "cmd.exe": "Programming",
    "git-bash.exe": "Programming",
    "unity.exe": "Programming",
    "unrealengine.exe": "Programming",
    "godot.exe": "Programming",
    "blender.exe": "Creative Work",
    "photoshop.exe": "Creative Work",
    "premiere.exe": "Creative Work",
    "afterfx.exe": "Creative Work",
    "davinciresolve.exe": "Creative Work",
    "figma.exe": "Creative Work",
    "obs64.exe": "Creative Work",
    "audacity.exe": "Creative Work",
    "notion.exe": "Productivity",
    "obsidian.exe": "Productivity",
    "winword.exe": "Productivity",
    "excel.exe": "Productivity",
    "powerpnt.exe": "Productivity",
    "explorer.exe": "Productivity",
    "discord.exe": "Communication",
    "slack.exe": "Communication",
    "teams.exe": "Communication",
    "whatsapp.exe": "Communication",
    "telegram.exe": "Communication",
    "spotify.exe": "Music",
    "vlc.exe": "Entertainment",
    "steam.exe": "Gaming",
    "epicgameslauncher.exe": "Gaming",
    "javaw.exe": "Gaming",
}

DOMAIN_CATEGORIES = {
    "github.com": "Programming",
    "gitlab.com": "Programming",
    "stackoverflow.com": "Programming",
    "developer.mozilla.org": "Programming",
    "docs.python.org": "Programming",
    "npmjs.com": "Programming",
    "pypi.org": "Programming",
    "leetcode.com": "Programming",
    "hackclub.com": "Programming",
    "replit.com": "Programming",
    "vercel.com": "Programming",
    "kaggle.com": "Programming",
    "huggingface.co": "Technology",
    "localhost": "Programming",
    "127.0.0.1": "Programming",
    "chatgpt.com": "Research",
    "claude.ai": "Research",
    "gemini.google.com": "Research",
    "perplexity.ai": "Research",
    "wikipedia.org": "Research",
    "arxiv.org": "Science",
    "scholar.google.com": "Research",
    "nasa.gov": "Science",
    "coursera.org": "Education",
    "edx.org": "Education",
    "khanacademy.org": "Education",
    "udemy.com": "Education",
    "ncert.nic.in": "Education",
    "brilliant.org": "Education",
    "notion.so": "Productivity",
    "docs.google.com": "Productivity",
    "drive.google.com": "Productivity",
    "calendar.google.com": "Productivity",
    "trello.com": "Productivity",
    "linear.app": "Productivity",
    "figma.com": "Creative Work",
    "canva.com": "Creative Work",
    "mail.google.com": "Communication",
    "discord.com": "Communication",
    "web.whatsapp.com": "Communication",
    "spotify.com": "Music",
    "music.youtube.com": "Music",
    "soundcloud.com": "Music",
    "youtube.com": "Entertainment",
    "netflix.com": "Entertainment",
    "twitch.tv": "Entertainment",
    "reddit.com": "Entertainment",
    "x.com": "Entertainment",
    "twitter.com": "Entertainment",
    "instagram.com": "Entertainment",
    "itch.io": "Gaming",
    "poki.com": "Gaming",
    "roblox.com": "Gaming",
    "store.steampowered.com": "Gaming",
    "bbc.com": "News",
    "reuters.com": "News",
    "theverge.com": "Technology",
    "techcrunch.com": "Technology",
}

# Official YouTube genre -> (GhostFlow category, prior weight)
YT_GENRE_PRIORS = {
    "music": ("Music", 7),
    "gaming": ("Gaming", 7),
    "news & politics": ("News", 6),
    "travel & events": ("Exploration & Adventure", 6),
    "education": ("Education", 5),
    "science & technology": ("Technology", 4),
    "comedy": ("Entertainment", 6),
    "sports": ("Entertainment", 6),
    "pets & animals": ("Entertainment", 5),
    "entertainment": ("Entertainment", 4),
    "film & animation": ("Entertainment", 4),
    "shows": ("Entertainment", 5),
    "movies": ("Entertainment", 5),
    "autos & vehicles": ("Technology", 3),
    "howto & style": ("Creative Work", 2),
    "people & blogs": ("Entertainment", 2),
    "nonprofits & activism": ("Research", 3),
}

YT_GENRE_MAP = {k: v[0] for k, v in YT_GENRE_PRIORS.items()}

CONTENT_KEYWORDS = {
    "Programming": [
        "python", "javascript", "typescript", "rust", "c++", "c#", "java", "golang",
        "react", "nextjs", "next.js", "node.js", "nodejs", "coding", "programming",
        "programmer", "developer", "software engineering", "software engineer",
        "algorithm", "algorithms", "data structure", "data structures", "dsa",
        "backend", "frontend", "fullstack", "full stack", "html", "css", "tailwind",
        "git", "github", "unity", "unreal engine", "godot", "game dev", "gamedev",
        "shader", "linux", "docker", "kubernetes", "fastapi", "django", "flask",
        "sqlite", "postgres", "postgresql", "mongodb", "vscode", "vs code",
        "cursor ai", "vibe coding", "leetcode", "api tutorial", "code with me",
        "web development", "app development", "machine learning", "deep learning",
        "neural network", "pytorch", "tensorflow", "devlog", "system design",
        "rest api", "websocket", "electron", "typescript tutorial", "python tutorial",
        "fireship", "freecodecamp", "traversy media", "codewithharry", "apna college",
        "bro code", "tech with tim", "neetcode", "theprimeagen", "brackeys", "code monkey",
    ],
    "Education": [
        "lecture", "full course", "crash course", "mathematics", "maths", "math",
        "calculus", "algebra", "trigonometry", "geometry", "physics", "chemistry",
        "biology", "class 9", "class 10", "class 11", "class 12", "cbse", "ncert",
        "jee", "neet", "upsc", "board exam", "exam preparation", "syllabus",
        "study with me", "one shot", "revision", "chapter", "lesson", "teaching",
        "teacher", "how to learn", "history of", "economics", "geography", "civics",
        "grammar", "english speaking", "sample paper", "pyq", "important questions",
        "physics wallah", "khan academy", "unacademy", "vedantu", "magnet brains",
        "dear sir", "shobhit nirwan", "prashant kirad", "next toppers", "edumantra",
        "organic chemistry tutor", "mit opencourseware", "ted-ed", "crashcourse",
    ],
    "Science": [
        "quantum", "relativity", "astronomy", "astrophysics", "space", "universe",
        "black hole", "nasa", "isro", "spacex", "rocket", "evolution", "genetics",
        "dna", "neuroscience", "brain", "experiment", "laboratory", "scientific",
        "physics explained", "cosmology", "atom", "atoms", "fusion", "nuclear",
        "thermodynamics", "electromagnetism", "particle physics", "solar system",
        "veritasium", "kurzgesagt", "3blue1brown", "vsauce", "mark rober",
        "smartereveryday", "minutephysics", "numberphile", "nilered", "pbs space time",
        "sciencephile", "action lab", "steven mould", "steve mould", "sabine hossenfelder",
    ],
    "Technology": [
        "artificial intelligence", "ai agent", "ai agents", "llm", "llms", "openai",
        "chatgpt", "gemini", "claude", "anthropic", "nvidia", "rtx", "gpu", "cpu",
        "processor", "hardware", "robotics", "robot", "arduino", "esp32", "raspberry pi",
        "electronics", "microcontroller", "cybersecurity", "smartphone", "iphone",
        "android", "laptop review", "tech review", "tech news", "gadgets",
        "mechanical engineering", "3d printing", "3d printer", "bambu lab", "cad",
        "startup", "silicon valley", "electric vehicle", "tesla", "semiconductor",
        "chipset", "benchmark", "pc build", "smartwatch",
        "mkbhd", "marques brownlee", "linus tech tips", "dave2d", "mrwhosetheboss",
        "tech burner", "geekyranjit", "trakin tech", "beebom", "jarrod's tech",
        "gamers nexus", "hardware unboxed", "two minute papers", "matt wolfe",
    ],
    "Exploration & Adventure": [
        "travel", "travel vlog", "expedition", "adventure", "trekking", "hiking",
        "mountain", "summit", "camping", "solo travel", "road trip", "backpacking",
        "exploring", "urban exploration", "urbex", "abandoned", "wilderness",
        "survival", "island", "ocean", "deep sea", "cave", "national geographic",
        "wildlife", "safari", "journey", "himalayas", "everest", "around the world",
        "hidden place", "forest", "desert", "antarctica", "moto vlog", "motovlog",
        "yes theory", "outdoor boys", "drew binsky", "bald and bankrupt", "passenger paramvir",
    ],
    "Research": [
        "documentary", "deep dive", "case study", "analysis", "breakdown",
        "investigation", "geopolitics", "biography", "how it works", "explained",
        "history", "economics explained", "business model", "financial crisis",
        "dhruv rathee", "mohak mangal", "nitish rajput", "vox", "johnny harris",
        "coldfusion", "wendover", "wendover productions", "real engineering",
        "polymatter", "half as interesting", "practical engineering", "fern",
        "lemmino", "think school", "soch by mohak mangal", "study iq",
    ],
    "Creative Work": [
        "blender", "3d modeling", "3d animation", "vfx", "after effects",
        "premiere pro", "davinci resolve", "photoshop", "illustrator", "figma",
        "ui design", "ux design", "ui/ux", "graphic design", "video editing",
        "color grading", "cinematography", "filmmaking", "photography", "drawing",
        "sketching", "digital art", "concept art", "sound design", "motion graphics",
        "animation tutorial", "pixel art", "character design", "typography",
        "blender guru", "cg geek", "corridor crew", "peter mckinnon", "gfxmentor",
    ],
    "Music": [
        "official music video", "music video", "official video", "official audio",
        "lyric video", "lyrics", "lofi", "lo-fi", "beats to study", "soundtrack",
        "ost", "full album", "concert", "live performance", "cover song", "acoustic",
        "piano cover", "guitar cover", "phonk", "remix", "instrumental", "jukebox",
        "song", "songs", "rap", "hip hop", "mashup", "unplugged", "symphony",
        "t-series", "vevo", "sony music", "zee music", "ncs", "nocopyrightsounds",
        "lofi girl", "coke studio", "yrf", "saregama", "tips official",
    ],
    "News": [
        "breaking news", "news today", "headlines", "live news", "current affairs",
        "world news", "economy news", "election", "press conference", "debate",
        "journalism", "daily news", "global news", "news update", "latest news",
        "bbc news", "cnn", "al jazeera", "wion", "firstpost", "ndtv", "aaj tak",
        "abp news", "india today", "lallantop", "the lallantop", "republic world",
    ],
    "Gaming": [
        "gameplay", "walkthrough", "playthrough", "let's play", "lets play",
        "minecraft", "valorant", "gta", "gta 5", "gta v", "gta 6", "bgmi", "pubg",
        "fortnite", "roblox", "elden ring", "cyberpunk", "counter strike", "cs2",
        "free fire", "speedrun", "esports", "boss fight", "gaming", "gamer", "smp",
        "modpack", "hardcore minecraft", "100 days", "ranked", "clutch", "livestream",
        "techno gamerz", "total gaming", "beastboyshub", "triggered insaan",
        "mythpat", "live insaan", "gamerfleet", "scout", "mortal", "jonathan gaming",
        "pewdiepie", "markiplier", "jacksepticeye", "dream", "technoblade", "shroud",
    ],
    "Entertainment": [
        "comedy", "stand up", "standup", "prank", "reaction", "roast", "sketch",
        "trailer", "official trailer", "teaser", "movie recap", "episode",
        "short film", "podcast", "funny", "memes", "meme", "challenge", "highlights",
        "unboxing", "vlog", "daily vlog", "parody", "blooper", "bloopers",
        "mrbeast", "carryminati", "bb ki vines", "ashish chanchlani", "harsh beniwal",
        "round2hell", "amit bhadana", "zakir khan", "samay raina", "tanmay bhat",
        "sourav joshi", "fukra insaan", "elvish yadav", "dude perfect", "sidemen",
    ],
}


def _compile_keyword(term: str) -> re.Pattern:
    clean = term.strip().lower()
    escaped = re.escape(clean)
    prefix = r"(?<!\w)" if clean and (clean[0].isalnum() or clean[0] == "_") else ""
    suffix = r"(?!\w)" if clean and (clean[-1].isalnum() or clean[-1] == "_") else ""
    return re.compile(f"{prefix}{escaped}{suffix}", re.IGNORECASE)


_COMPILED_KEYWORDS: dict[str, list[re.Pattern]] = {
    cat: [_compile_keyword(w) for w in words]
    for cat, words in CONTENT_KEYWORDS.items()
}


def _parse_meta_sections(meta: str) -> dict[str, str]:
    result = {"genre": "", "tags": "", "hashtags": "", "desc": ""}
    if not meta:
        return result

    desc_parts = []
    for chunk in meta.split("|"):
        part = chunk.strip()
        if not part:
            continue
        low = part.lower()
        if low.startswith("genre:"):
            result["genre"] = part[6:].strip().lower()
        elif low.startswith("tags:"):
            result["tags"] = part[5:].strip().lower()
        elif low.startswith("hashtags:"):
            result["hashtags"] = part[9:].strip().lower()
        else:
            desc_parts.append(part.lower())

    result["desc"] = " ".join(desc_parts)

    if not result["genre"] and result["desc"]:
        for genre_key in YT_GENRE_PRIORS:
            if _compile_keyword(genre_key).search(result["desc"]):
                result["genre"] = genre_key
                break

    return result


def _count_matches(patterns: list[re.Pattern], text: str) -> int:
    if not text:
        return 0
    return sum(1 for pat in patterns if pat.search(text))


def _score_content(title: str, channel: str, meta: str) -> str:
    title_l = (title or "").lower()
    channel_l = (channel or "").lower()
    sections = _parse_meta_sections(meta)

    scores = {cat: 0 for cat in CONTENT_KEYWORDS}

    genre_key = sections["genre"]
    if genre_key in YT_GENRE_PRIORS:
        mapped_cat, prior_weight = YT_GENRE_PRIORS[genre_key]
        scores[mapped_cat] += prior_weight

    tags_text = f"{sections['tags']} {sections['hashtags']}".strip()
    desc_text = sections["desc"]

    for cat, patterns in _COMPILED_KEYWORDS.items():
        title_hits = _count_matches(patterns, title_l)
        channel_hits = _count_matches(patterns, channel_l)
        tag_hits = _count_matches(patterns, tags_text)
        desc_hits = _count_matches(patterns, desc_text)

        scores[cat] += min(title_hits, 4) * 4
        scores[cat] += min(channel_hits, 2) * 5
        scores[cat] += min(tag_hits, 3) * 2
        scores[cat] += min(desc_hits, 2) * 1

    best_cat = max(scores, key=lambda c: scores[c])
    if scores[best_cat] > 0:
        return best_cat

    return "Entertainment"


def classify_activity(
    app_name: str,
    window_title: str = "",
    domain: str = "",
    page_title: str = "",
    content_id: str = "",
    content_title: str = "",
    content_channel: str = "",
    content_meta: str = "",
    productive_cats: list | None = None,
) -> tuple[str, bool]:
    if productive_cats is None:
        productive_cats = DEFAULT_PRODUCTIVE_CATEGORIES

    app_l = (app_name or "").lower().strip()
    domain_l = (domain or "").lower().strip().removeprefix("www.")
    if domain_l in ("m.youtube.com", "youtu.be"):
        domain_l = "youtube.com"
    cid_l = (content_id or "").lower().strip()
    chan_l = (content_channel or "").lower().strip()

    rules = get_custom_rules()

    if cid_l and cid_l in rules.get("content_id", {}):
        cat = rules["content_id"][cid_l]
        return cat, (cat in productive_cats)

    if chan_l and chan_l in rules.get("channel", {}):
        cat = rules["channel"][chan_l]
        return cat, (cat in productive_cats)

    if domain_l and domain_l in rules.get("domain", {}):
        cat = rules["domain"][domain_l]
        return cat, (cat in productive_cats)

    if app_l and app_l in rules.get("app", {}):
        cat = rules["app"][app_l]
        return cat, (cat in productive_cats)

    if content_title or content_channel:
        cat = _score_content(content_title, content_channel, content_meta)
        return cat, (cat in productive_cats)

    if domain_l:
        if "google." in domain_l or "bing.com" in domain_l or "duckduckgo.com" in domain_l:
            cat = _score_content(page_title, "", "")
            if cat != "Entertainment":
                return cat, (cat in productive_cats)
            return "Research", ("Research" in productive_cats)

        if domain_l in DOMAIN_CATEGORIES:
            cat = DOMAIN_CATEGORIES[domain_l]
            return cat, (cat in productive_cats)

        for known_domain, cat in DOMAIN_CATEGORIES.items():
            if domain_l.endswith("." + known_domain):
                return cat, (cat in productive_cats)

        if page_title:
            pt_l = page_title.lower()
            scores = {
                c: min(_count_matches(pats, pt_l), 3) * 2
                for c, pats in _COMPILED_KEYWORDS.items()
            }
            best = max(scores, key=lambda c: scores[c])
            if scores[best] > 0:
                return best, (best in productive_cats)

    if app_l in APP_CATEGORIES:
        cat = APP_CATEGORIES[app_l]
        return cat, (cat in productive_cats)

    return "Other", ("Other" in productive_cats)