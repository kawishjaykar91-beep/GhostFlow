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

YT_GENRE_MAP = {
    "education": "Education",
    "science & technology": "Technology",
    "gaming": "Gaming",
    "music": "Music",
    "news & politics": "News",
    "travel & events": "Exploration & Adventure",
    "comedy": "Entertainment",
    "entertainment": "Entertainment",
    "film & animation": "Entertainment",
    "sports": "Entertainment",
}

CONTENT_KEYWORDS = {
    "Programming": [
        "python", "javascript", "typescript", "rust", "c++", "c#", "java", "react",
        "nextjs", "node.js", "coding", "programming", "programmer", "developer",
        "software engineering", "algorithm", "data structure", "dsa", "backend",
        "frontend", "fullstack", "html", "css", "tailwind", "git", "github",
        "unity tutorial", "game dev", "gamedev", "shader", "linux", "docker",
        "fastapi", "django", "flask", "sqlite", "postgres", "vscode", "cursor ai",
        "vibe coding", "leetcode", "api tutorial", "build a", "code with me",
        "web development", "app development", "machine learning", "deep learning",
    ],
    "Education": [
        "lecture", "full course", "crash course", "mathematics", "math", "calculus",
        "algebra", "trigonometry", "geometry", "physics", "chemistry", "biology",
        "class 10", "class 11", "class 12", "cbse", "ncert", "jee", "neet",
        "exam", "syllabus", "study with me", "one shot", "revision", "chapter",
        "lesson", "teaching", "teacher", "explained", "how to learn", "history of",
        "economics", "geography", "civics", "grammar", "english speaking",
    ],
    "Science": [
        "quantum", "relativity", "astronomy", "astrophysics", "space", "universe",
        "black hole", "nasa", "isro", "rocket", "evolution", "genetics", "dna",
        "neuroscience", "brain", "experiment", "laboratory", "veritasium",
        "kurzgesagt", "3blue1brown", "vsauce", "mark rober", "scientific",
        "physics explained", "cosmology", "atom", "fusion", "nuclear",
    ],
    "Technology": [
        "artificial intelligence", "ai agent", "llm", "openai", "gemini", "claude",
        "nvidia", "rtx", "gpu", "cpu", "processor", "hardware", "robotics",
        "arduino", "esp32", "electronics", "microcontroller", "cybersecurity",
        "smartphone", "laptop review", "tech news", "gadgets", "mkbhd",
        "linus tech tips", "fireship", "mechanical engineering", "3d printing",
        "startup", "silicon valley", "ev", "tesla", "semiconductor",
    ],
    "Exploration & Adventure": [
        "travel", "vlog", "expedition", "adventure", "trekking", "hiking",
        "mountain", "summit", "camping", "solo travel", "road trip", "backpacking",
        "exploring", "urban exploration", "urbex", "abandoned", "wilderness",
        "survival", "island", "ocean", "deep sea", "cave", "national geographic",
        "wildlife", "safari", "journey", "country", "tour", "himalayas", "everest",
        "around the world", "hidden place", "forest", "desert", "antarctica",
    ],
    "Research": [
        "documentary", "deep dive", "case study", "analysis", "breakdown",
        "investigation", "geopolitics", "biography", "how it works", "inside",
        "dhruv rathee", "mohak mangal", "nitish rajput", "vox", "johnny harris",
        "coldfusion", "wendover", "real engineering", "benchmark", "architecture",
    ],
    "Creative Work": [
        "blender", "3d modeling", "3d animation", "vfx", "after effects",
        "premiere pro", "davinci resolve", "photoshop", "illustrator", "figma",
        "ui design", "ux design", "graphic design", "video editing", "color grading",
        "cinematography", "filmmaking", "photography", "drawing", "sketching",
        "digital art", "concept art", "sound design", "motion graphics",
    ],
    "Music": [
        "official music video", "music video", "lyric video", "lyrics", "lofi",
        "lo-fi", "beats to study", "soundtrack", "ost", "album", "concert",
        "live performance", "cover song", "acoustic", "piano", "guitar",
        "phonk", "remix", "instrumental", "playlist", "audio", "song",
    ],
    "News": [
        "breaking news", "news today", "headlines", "live news", "current affairs",
        "world news", "economy news", "election", "press conference", "debate",
        "journalism", "daily news", "global news", "update",
    ],
    "Gaming": [
        "gameplay", "walkthrough", "playthrough", "let's play", "lets play",
        "minecraft", "valorant", "gta", "bgmi", "pubg", "fortnite", "roblox",
        "elden ring", "cyberpunk", "counter strike", "cs2", "free fire",
        "speedrun", "esports", "boss fight", "gaming", "gamer", "smp", "modpack",
    ],
    "Entertainment": [
        "comedy", "stand up", "standup", "prank", "reaction", "roast", "sketch",
        "trailer", "teaser", "movie recap", "episode", "short film", "podcast",
        "funny", "memes", "challenge", "mrbeast", "highlights", "drama", "unboxing",
    ],
}


def _score_content(title: str, channel: str, meta: str) -> str:
    title_l = (title or "").lower()
    channel_l = (channel or "").lower()
    meta_l = (meta or "").lower()

    scores = {cat: 0 for cat in CONTENT_KEYWORDS}

    for cat, words in CONTENT_KEYWORDS.items():
        for w in words:
            if w in title_l:
                scores[cat] += 3
            if w in channel_l:
                scores[cat] += 2
            if w in meta_l:
                scores[cat] += 1

    best_cat = max(scores, key=lambda c: scores[c])
    if scores[best_cat] > 0:
        return best_cat

    for genre_key, mapped_cat in YT_GENRE_MAP.items():
        if genre_key in meta_l:
            return mapped_cat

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
    productive_cats: list | None = None
) -> tuple[str, bool]:
    if productive_cats is None:
        productive_cats = DEFAULT_PRODUCTIVE_CATEGORIES

    app_l = (app_name or "").lower().strip()
    domain_l = (domain or "").lower().strip().removeprefix("www.")
    cid_l = (content_id or "").lower().strip()

    rules = get_custom_rules()

    if cid_l and cid_l in rules.get("content_id", {}):
        cat = rules["content_id"][cid_l]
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
            scores = {c: 0 for c in CONTENT_KEYWORDS}
            pt_l = page_title.lower()
            for c, words in CONTENT_KEYWORDS.items():
                for w in words:
                    if w in pt_l:
                        scores[c] += 2
            best = max(scores, key=lambda c: scores[c])
            if scores[best] > 0:
                return best, (best in productive_cats)

    if app_l in APP_CATEGORIES:
        cat = APP_CATEGORIES[app_l]
        return cat, (cat in productive_cats)

    return "Other", ("Other" in productive_cats)