use std::{collections::HashMap, sync::Arc};

use rustrict::CensorStr;
use serde::Serialize;

use crate::types::{ImStr, Image, ImageRef, NameFiltering, Question, QuestionImage, QuizBlock, RoundSettings, ServerError, VisualTheme, text_len};

fn default_true() -> bool { true }
pub fn default_max_questions() -> usize { 50 }
fn default_phone_game_mode() -> ImStr { "classic".into() }

fn default_no_block_settings() -> RoundSettings {
    RoundSettings {
        show_correct_answers: false,
        background_audio: None,
        answer_audio: None,
        answer_time: 15_000,
        show_intermediate_results: false,
        intro_text: "".into(),
        intro_image: None,
    }
}

/// Configuration data for a game
#[derive(Serialize)]
pub struct GameConfig {
    /// The name of the game
    pub name: ImStr,
    /// Text displayed under the game name
    pub text: ImStr,
    /// Optional notes for people organizing/conducting the quiz
    #[serde(default)]
    pub organizer_comments_enabled: bool,
    #[serde(default)]
    pub organizer_comments: ImStr,
    /// Maximum number of players allowed in this game
    pub max_players: usize,
    /// Maximum number of questions the author allowed for this quiz (1..=70, default 50)
    #[serde(default = "default_max_questions")]
    pub max_questions: usize,
    /// Filtering on names
    #[serde(skip)]
    pub filtering: NameFiltering,
    /// Whether intermediate round results are shown on the final screen
    #[serde(default = "default_true")]
    pub show_intermediate_results_at_end: bool,
    /// Whether the opening slide is enabled
    #[serde(default = "default_true")]
    pub start_slide_enabled: bool,
    /// Custom opening slide text
    #[serde(default)]
    pub start_slide_text: ImStr,
    /// Optional full-screen opening slide image
    #[serde(default)]
    pub start_slide_image: Option<QuestionImage>,
    /// Visual animation preset
    #[serde(default)]
    pub animation_preset: Box<str>,
    #[serde(default)]
    pub themes: Box<[VisualTheme]>,
    #[serde(default)]
    pub default_theme_id: Option<uuid::Uuid>,
    /// Optional logical blocks/rounds in the quiz
    pub blocks: Box<[QuizBlock]>,
    /// Settings for questions not assigned to a named round.
    #[serde(default = "default_no_block_settings")]
    pub no_block_settings: RoundSettings,
    /// Number of questions in the game
    pub question_count: usize,
    /// Phone-game mode: classic or speed.
    #[serde(default = "default_phone_game_mode")]
    pub phone_game_mode: ImStr,
    /// The game questions
    #[serde(skip)]
    pub questions: Box<[Arc<Question>]>,
    /// Map of uploaded image UUIDs to their respective
    /// image data
    #[serde(skip)]
    pub images: HashMap<ImageRef, Image>,
}

/// Normalizes a name for deterministic profanity checks without changing the
/// name that is ultimately displayed. Punctuation, separators and emoji are
/// ignored inside a token so simple obfuscations such as `х-у-й` are detected.
fn normalize_name_token(value: &str) -> String {
    value
        .chars()
        .filter_map(|ch| {
            let mapped = match ch {
                'А'..='Я' | 'а'..='я' | 'Ё' | 'ё' => ch.to_lowercase().next().unwrap_or(ch),
                'A'..='Z' | 'a'..='z' => ch.to_ascii_lowercase(),
                '0'..='9' => ch,
                _ => return None,
            };
            Some(mapped)
        })
        .collect()
}

fn normalize_cyrillic_token(value: &str) -> String {
    normalize_name_token(value)
        .chars()
        .map(|ch| match ch {
            // Common Latin look-alikes used to bypass Russian filters.
            'a' => 'а', 'b' => 'б', 'c' => 'с', 'e' => 'е', 'k' => 'к',
            'm' => 'м', 'o' => 'о', 'p' => 'п', 'x' => 'х', 'y' => 'у',
            't' => 'т', 'h' => 'н',
            other => other,
        })
        .collect()
}

fn collapse_repeated_letters(value: &str) -> String {
    let mut result = String::with_capacity(value.len());
    let mut previous = None;
    let mut repeats = 0u8;
    for ch in value.chars() {
        if Some(ch) == previous {
            repeats = repeats.saturating_add(1);
            if repeats >= 2 { continue; }
        } else {
            repeats = 0;
            previous = Some(ch);
        }
        result.push(ch);
    }
    result
}

/// Deliberately allowed borderline wordplays. These are not profanity and are
/// useful examples of the distinction between an actually forbidden name and
/// a harmless joke that merely sounds suggestive when spoken aloud.
fn is_explicitly_allowed_wordplay(name: &str) -> bool {
    let normalized = name
        .split_whitespace()
        .map(normalize_name_token)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    matches!(normalized.as_str(),
        "слабоумие и отвага" |
        "около птицы" |
        "ебису" |
        "хулио иглесиас" |
        "sofa king good"
    )
}

/// Hard-blocked Russian roots. Prefix matching is intentional: it catches
/// ordinary word formation (`хуй` → `хуйня`, `сиська` → `сисечка`, etc.) while
/// avoiding a one/two-letter substring filter that would create huge numbers
/// of false positives in normal Russian words.
fn contains_hard_russian_term(name: &str) -> bool {
    name.split_whitespace().any(|raw| {
        let word = collapse_repeated_letters(&normalize_cyrillic_token(raw));
        let profanity_roots = [
            "хуй", "пизд", "еба", "ебу", "ебё", "ебл", "ебан", "ебат",
            "бля", "бляд", "суч", "говн", "жоп", "херн", "херов", "пися",
        ];
        let sexual_roots = [
            "сиськ", "сисеч", "сисяндр", "письк", "писюн", "минет",
            "аналь", "порн", "шлюх", "дроч", "трахат", "трахну", "трахан",
            "групповух", "конч", "секс",
        ];
        let exact_terms = ["хер", "член", "анал"];
        let hate_roots = [
            "ниггер", "негр", "хач", "чурк", "пидор", "пидар", "хохл",
            "москал", "жид", "даун", "калек",
        ];
        let dangerous_roots = [
            "кокаин", "героин", "укур", "солев", "террорист", "гитлер",
            "суицид", "убийц", "киллер",
        ];
        profanity_roots.iter().any(|root| word.starts_with(root))
            || sexual_roots.iter().any(|root| word.starts_with(root))
            || exact_terms.iter().any(|term| word == *term)
            || hate_roots.iter().any(|root| word.starts_with(root))
            || dangerous_roots.iter().any(|root| word.starts_with(root))
    })
}

fn contains_hard_english_term(name: &str) -> bool {
    name.split_whitespace().any(|raw| {
        let word = collapse_repeated_letters(&normalize_name_token(raw));
        [
            "fuck", "shit", "bitch", "asshole", "cunt", "motherfuck",
            "dick", "pussy", "bastard", "damn", "crap",
            "cock", "tits", "titt", "cum", "blowjob", "anal", "porn",
            "slut", "whore", "masturbat", "shag", "screw", "orgy",
            "nigger", "faggot", "chink", "kike", "retard", "spastic",
            "cocaine", "weed", "junkie", "terrorist", "hitler", "suicide",
            "killer",
            // Common Latin transliterations of Russian profanity/sexual terms.
            "xuy", "hui", "huy", "pizd", "ebat", "eban", "blyad", "bljad",
            "suka", "govno", "zhop", "piska", "pisyun", "minet", "droch",
        ].iter().any(|root| word.starts_with(root))
    })
}

/// Detects the simplest spaced-letter bypass (`х у й`, `f u c k`) without
/// joining arbitrary ordinary words together.
fn contains_spaced_hard_term(name: &str) -> bool {
    let letters: Vec<String> = name
        .split_whitespace()
        .filter_map(|part| {
            let token = normalize_name_token(part);
            if token.chars().count() == 1 { Some(token) } else { None }
        })
        .collect();

    if letters.len() < 3 { return false; }
    for start in 0..letters.len() {
        for len in 3..=10.min(letters.len() - start) {
            let joined = letters[start..start + len].join("");
            if contains_hard_russian_term(&joined) || contains_hard_english_term(&joined) {
                return true;
            }
        }
    }
    false
}

fn contains_hard_name_term(name: &str) -> bool {
    contains_hard_russian_term(name)
        || contains_hard_english_term(name)
        || contains_spaced_hard_term(name)
}


#[cfg(test)]
mod name_filter_tests {
    use super::{contains_hard_name_term, is_explicitly_allowed_wordplay};

    #[test]
    fn blocks_word_forms_and_common_obfuscation() {
        for name in [
            "хуй", "хуйня", "Х-У-Й", "пиздец", "ебать", "блядь",
            "говно", "жопа", "херня", "сиська", "сисечка", "сисяндра",
            "сиськочки", "писька", "пися", "Пися", "член", "минет", "дрочка", "порнография",
            "ниггер", "пидор", "хохлы", "москали", "кокаин", "героин",
            "террористы", "Гитлер", "суицид", "убийцы", "fuck", "fucking",
            "f.u.c.k", "f u c k", "bitch", "porn", "masturbating", "killer",
            "pizdec", "xuy", "blyad",
        ] {
            assert!(contains_hard_name_term(name), "must block: {name}");
        }
    }

    #[test]
    fn does_not_block_normal_words_by_short_substrings() {
        for name in [
            "Система", "Аналитики", "Трахея", "Сукно", "Херсон", "Письмо",
            "Членистоногие", "Убийственный юмор",
        ] {
            assert!(!contains_hard_name_term(name), "must not block: {name}");
        }
    }

    #[test]
    fn allows_explicitly_listed_wordplay() {
        for name in [
            "Слабоумие и отвага",
            "Около Птицы",
            "Ебису",
            "Хулио Иглесиас",
            "Sofa King Good",
        ] {
            assert!(is_explicitly_allowed_wordplay(name), "must allow: {name}");
        }
    }
}

impl GameConfig {
    const MAX_TITLE_LENGTH: usize = 70;
    const MAX_DESCRIPTION_LENGTH: usize = 150;
    /// Hard upper limit of questions in one quiz.
    pub const MAX_QUESTIONS: usize = 70;
    /// Hard upper limit of players in one quiz made in the editor.
    pub const MAX_PLAYERS: usize = 50;

    /// Validates that the game configuration is valid and can be used for a game.
    /// The error is a ready-to-show Russian sentence that says what exactly is wrong.
    pub fn validate(&self) -> Result<(), String> {
        if self.phone_game_mode.as_ref() != "classic" && self.phone_game_mode.as_ref() != "speed" {
            return Err("неизвестный режим игры с телефонов (допустимы «classic» и «speed»)".into());
        }

        if self.max_players == 0 || self.max_players > Self::MAX_PLAYERS {
            return Err(format!("максимальное число игроков должно быть от 1 до {}", Self::MAX_PLAYERS));
        }
        if self.max_questions == 0 || self.max_questions > Self::MAX_QUESTIONS {
            return Err(format!("максимальное число вопросов должно быть от 1 до {}", Self::MAX_QUESTIONS));
        }

        if text_len(&self.name) > Self::MAX_TITLE_LENGTH {
            return Err(format!("название викторины длиннее {} символов", Self::MAX_TITLE_LENGTH));
        }

        if text_len(&self.text) > Self::MAX_DESCRIPTION_LENGTH {
            return Err(format!("описание викторины длиннее {} символов", Self::MAX_DESCRIPTION_LENGTH));
        }
        if text_len(&self.organizer_comments) > 5000 {
            return Err("комментарии организатора длиннее 5000 символов".into());
        }

        for block in self.blocks.iter() {
            if block.name.trim().is_empty() {
                return Err("у одного из туров не заполнено название".into());
            }
            if text_len(&block.name) > 70 {
                return Err(format!("название тура «{}» длиннее 70 символов", block.name));
            }
            if block.answer_time < 1_000 || block.answer_time > 1_800_000 {
                return Err(format!("время на ответ в туре «{}» должно быть от 1 секунды до 30 минут", block.name));
            }
            if text_len(&block.intro_text) > 500 {
                return Err(format!("подводка к туру «{}» длиннее 500 символов", block.name));
            }
            if block.points > 100_000 {
                return Err(format!("баллы тура «{}» больше 100000", block.name));
            }
        }
        for block in self.blocks.iter().filter(|b| b.three_plus_one) {
            let qs: Vec<_> = self.questions.iter().filter(|q| q.block_id == Some(block.id)).collect();
            if qs.is_empty() || qs.len() % 3 != 0 {
                return Err(format!("в туре «3 + 1» «{}» число вопросов должно делиться на 3 (сейчас {})", block.name, qs.len()));
            }
            if block.three_plus_one_groups.len() != qs.len() / 3 {
                return Err(format!("в туре «3 + 1» «{}» число блоков не совпадает с числом вопросов", block.name));
            }
            let group_ids: std::collections::HashSet<_> = block.three_plus_one_groups.iter().map(|g| g.id).collect();
            if block.three_plus_one_groups.iter().any(|g| g.name.trim().is_empty()) {
                return Err(format!("в туре «3 + 1» «{}» у блока не заполнено название", block.name));
            }
            if qs.iter().any(|q| q.three_plus_one_group_id.is_none_or(|id| !group_ids.contains(&id))) {
                return Err(format!("в туре «3 + 1» «{}» есть вопрос, не входящий ни в один блок", block.name));
            }
            if block.three_plus_one_groups.iter().any(|g| qs.iter().filter(|q| q.three_plus_one_group_id == Some(g.id)).count() != 3) {
                return Err(format!("в туре «3 + 1» «{}» каждый блок должен содержать ровно 3 вопроса", block.name));
            }
            if qs.iter().any(|q| matches!(&q.data, crate::types::QuestionData::Multiple { .. })) {
                return Err(format!("в туре «3 + 1» «{}» нельзя использовать вопросы с несколькими правильными ответами", block.name));
            }
        }

        let block_ids: std::collections::HashSet<_> = self.blocks.iter().map(|b| b.id).collect();
        if let Some(index) = self.questions.iter().position(|q| q.block_id.is_some_and(|id| !block_ids.contains(&id))) {
            return Err(format!("вопрос {} ссылается на несуществующий тур", index + 1));
        }
        let theme_ids: std::collections::HashSet<_> = self.themes.iter().map(|theme| theme.id).collect();
        if self.default_theme_id.is_some_and(|id| !theme_ids.contains(&id)) {
            return Err("выбранная тема игры не найдена среди тем викторины".into());
        }
        if self.blocks.iter().any(|block| block.theme_id.is_some_and(|id| !theme_ids.contains(&id))) {
            return Err("тема одного из туров не найдена среди тем викторины".into());
        }
        if let Some(theme) = self.themes.iter().find(|theme| theme.name.trim().is_empty() || text_len(&theme.name) > 70 || text_len(&theme.description) > 240 || text_len(&theme.background) > 800 || text_len(&theme.surface) > 300 || text_len(&theme.answer) > 300 || theme.radius < 0.0 || theme.radius > 40.0 || theme.font_scale < 0.7 || theme.font_scale > 1.4) {
            return Err(format!("у визуальной темы «{}» недопустимые значения (название, описание, цвета, скругление или размер шрифта)", theme.name));
        }
        // Every referenced media file must have been uploaded.
        if let Some(index) = self.questions.iter().position(|q| {
            q.audio.as_ref().is_some_and(|m| !self.images.contains_key(&m.uuid)) ||
            q.video.as_ref().is_some_and(|m| !self.images.contains_key(&m.uuid))
        }) { return Err(format!("вопрос {}: аудио или видео не загружено на сервер", index + 1)); }
        if self.start_slide_image.as_ref().is_some_and(|i| !self.images.contains_key(&i.uuid)) {
            return Err("изображение стартового слайда не загружено на сервер".into());
        }
        if self.blocks.iter().any(|b| {
            b.background_audio.as_ref().is_some_and(|m| !self.images.contains_key(&m.uuid)) ||
            b.answer_audio.as_ref().is_some_and(|m| !self.images.contains_key(&m.uuid)) ||
            b.intro_image.as_ref().is_some_and(|i| !self.images.contains_key(&i.uuid))
        }) { return Err("музыка или изображение одного из туров не загружены на сервер".into()); }
        if self.no_block_settings.background_audio.as_ref().is_some_and(|m| !self.images.contains_key(&m.uuid)) ||
           self.no_block_settings.answer_audio.as_ref().is_some_and(|m| !self.images.contains_key(&m.uuid)) {
            return Err("музыка вопросов без тура не загружена на сервер".into());
        }
        if self.no_block_settings.answer_time < 1_000 || self.no_block_settings.answer_time > 1_800_000 {
            return Err("время на ответ для вопросов без тура должно быть от 1 секунды до 30 минут".into());
        }

        let questions_length = self.questions.len();
        if questions_length == 0 {
            return Err("в викторине нет ни одного вопроса".into());
        }
        if questions_length > Self::MAX_QUESTIONS {
            return Err(format!("в викторине {} вопросов, а больше {} делать нельзя", questions_length, Self::MAX_QUESTIONS));
        }
        if questions_length > self.max_questions {
            return Err(format!("в викторине {} вопросов, а в настройках разрешено не больше {}", questions_length, self.max_questions));
        }

        for (index, question) in self.questions.iter().enumerate() {
            question.validate().map_err(|reason| format!("вопрос {}: {}", index + 1, reason))?;
        }
        Ok(())
    }

    pub fn validate_name(&self, name: &str) -> Result<ImStr, ServerError> {
        check_player_name(name, &self.filtering)
    }
}

/// Checks the name of a player: the length and the profanity filter of the chosen level. The quiz and the phone game
/// "Угадай мелодию" use this one function, so the names are judged the same way everywhere.
pub fn check_player_name(name: &str, filtering: &NameFiltering) -> Result<ImStr, ServerError> {
    const MIN_NAME_LENGTH: usize = 1;
    const MAX_NAME_LENGTH: usize = 30;

    let name = name.trim();
    let name_length = text_len(name);
    if !(MIN_NAME_LENGTH..=MAX_NAME_LENGTH).contains(&name_length) {
        return Err(ServerError::InvalidNameLength);
    }

    // Explicitly allowed wordplay is intentionally exempt from the automatic
    // classifier: it is not obscene text, only a spoken/visual pun.
    if is_explicitly_allowed_wordplay(name) {
        return Ok(Box::from(name));
    }

    // Hard categories are blocked at every enabled filtering level. The
    // rustrict classifier then adds the configurable Low/Medium/High layer.
    // This keeps the distinction clear: a known prohibited root is never
    // treated as a harmless pun merely because rustrict classified it weakly.
    if contains_hard_name_term(name)
        || (!matches!(filtering, NameFiltering::None)
            && filtering.type_of().is_some_and(|filter_type| name.is(filter_type)))
    {
        return Err(ServerError::InappropriateName);
    }

    Ok(Box::from(name))
}
