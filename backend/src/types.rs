use bytes::Bytes;
use rand::Rng;
use serde::{Deserialize, Serialize, de::Visitor, ser::SerializeMap};
use std::{collections::HashMap, fmt::Display, hash::Hash, str::FromStr, time::Duration};
use uuid::Uuid;

use crate::{game::GameRef, session::SessionId};

/// Immutable string type
pub type ImStr = Box<str>;

/// Length of a text the way the editor counts it (UTF-16 units, like JavaScript `.length`).
///
/// `str::len()` counts BYTES: a Cyrillic letter is 2 bytes, so every limit written in "characters"
/// (question 400, answer 150, title 70 ...) used to reject Russian text twice as short as allowed.
pub fn text_len(value: &str) -> usize {
    value.encode_utf16().count()
}

#[derive(Debug, Copy, Clone, Serialize)]
pub enum ServerError {
    /// Provided message was malformed
    MalformedMessage,
    /// The provided token didn't match up to any game
    InvalidToken,
    /// The provided username doesn't meet the requirements
    InvalidNameLength,
    /// The provided username is already in use
    UsernameTaken,
    /// Provided name was not allowed/inappropriate
    InappropriateName,
    /// The game is already started or finish so cannot be joined
    NotJoinable,
    /// The game is already at max capacity
    CapacityReached,
    /// An action was attempting on a player that wasn't found
    UnknownPlayer,
    /// Something unexpected went wrong on the server
    Unexpected,
    /// Didn't have permission to complete that action
    InvalidPermission,
    /// Message was received but wasn't expected at the current
    /// state
    UnexpectedMessage,
    /// Provided answer is not valid for the type of question
    InvalidAnswer,
}

/// Type for the different levels of profanity filtering
/// on player names
#[derive(Debug, Deserialize)]
pub enum NameFiltering {
    /// Don't filter names anything goes
    None,
    /// Only stop the more severe names
    Low,
    /// Stop anything thats above mild
    Medium,
    /// Filter out any names that might be inappropriate
    High,
}

impl NameFiltering {
    /// Returns the rustrict type of filtering for
    /// this level or None if filtering is disabled
    pub fn type_of(&self) -> Option<rustrict::Type> {
        Some(match self {
            NameFiltering::Low => rustrict::Type::SEVERE,
            NameFiltering::Medium => rustrict::Type::MODERATE_OR_HIGHER,
            NameFiltering::High => rustrict::Type::INAPPROPRIATE,
            NameFiltering::None => return None,
        })
    }
}

/// Actions that can be executed by the host
/// session of a game
#[derive(Debug, Copy, Clone, Deserialize)]
pub enum HostAction {
    /// Progress to the next state
    Next,
    /// Start the game from the lobby when the host decides it is time.
    Start,
    /// Reset the game and all its state back to lobby
    Reset,
    /// Resume from a selected question after a force majeure. Existing scores are kept.
    Jump,
    /// Start the answer timer after the projector finishes a question video.
    StartQuestionTimer,
    /// Pause or resume the running game.
    TogglePause,
    /// Skip the current question without awarding points for it.
    SkipQuestion,
    /// Finish the current game and show final results.
    Finish,
}

/// Reasons why a player was removed from the game
#[derive(Debug, Copy, Clone, Serialize, PartialEq, Eq)]
pub enum RemoveReason {
    /// Player was manually kicked by the host
    RemovedByHost,
    /// The host disconnected ending the game
    HostDisconnect,
    /// Connection was lost to the player
    LostConnection,
    /// Player disconnected
    Disconnected,
}

/// Type alias for UUIDs used to represent image references
pub type ImageRef = Uuid;
pub type MediaRef = Uuid;

/// Images stored within games
#[derive(Debug, Clone)]
pub struct Image {
    /// Mime type for the image
    pub mime: Box<str>,
    /// The image data bytes
    pub data: Bytes,
}

/// Settings for questions that are not assigned to a named round.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualThemeFont {
    pub id: Uuid,
    pub name: ImStr,
    pub format: ImStr,
    #[serde(rename = "dataUrl")]
    pub data_url: ImStr,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VisualThemeDecoration {
    pub id: Uuid,
    pub name: ImStr,
    pub src: ImStr,
    pub kind: ImStr,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub opacity: f32,
    pub rotation: f32,
    #[serde(rename = "zIndex")]
    pub z_index: i32,
    pub animation: ImStr,
    #[serde(default)]
    pub duration_ms: Option<u32>,
    #[serde(default)]
    pub delay_ms: Option<u32>,
    #[serde(default)]
    pub amplitude: Option<f32>,
    #[serde(default)]
    pub smoothness: Option<f32>,
    #[serde(default)]
    #[serde(rename = "loop")]
    pub loop_: Option<bool>,
    #[serde(default)]
    pub easing: Option<ImStr>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VisualThemeKeyframe {
    pub time_ms: f32,
    pub value: f32,
    #[serde(default)]
    pub easing: Option<ImStr>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VisualThemeLayer {
    pub id: ImStr,
    pub name: ImStr,
    pub kind: ImStr,
    #[serde(default)]
    pub role: Option<ImStr>,
    #[serde(rename = "lockedDelete")]
    pub locked_delete: bool,
    #[serde(rename = "lockedMove")]
    pub locked_move: bool,
    pub visible: bool,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub opacity: f32,
    pub rotation: f32,
    #[serde(rename = "zIndex")]
    pub z_index: i32,
    #[serde(default)]
    pub keyframes: HashMap<ImStr, Box<[VisualThemeKeyframe]>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VisualThemeScreen {
    pub background: ImStr,
    #[serde(default)]
    pub background_image: Option<ImStr>,
    #[serde(default = "default_background_fit")]
    pub background_fit: ImStr,
    #[serde(default)]
    pub decorations: Box<[VisualThemeDecoration]>,
    #[serde(default)]
    pub layers: Box<[VisualThemeLayer]>,
}

fn default_background_fit() -> ImStr { "cover".into() }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VisualTheme {
    pub id: Uuid,
    pub name: ImStr,
    #[serde(default)]
    pub description: ImStr,
    pub background: ImStr,
    pub surface: ImStr,
    pub accent: ImStr,
    pub accent_text: ImStr,
    pub text: ImStr,
    pub answer: ImStr,
    pub answer_text: ImStr,
    pub radius: f32,
    pub font_scale: f32,
    /// Opacity of the plates (answers, comments), 0..1; absent means opaque
    #[serde(default)]
    pub plate_opacity: Option<f32>,
    #[serde(default = "default_true")]
    pub shadow: bool,
    #[serde(default)]
    pub font: Option<VisualThemeFont>,
    #[serde(default)]
    pub fonts: HashMap<ImStr, Option<VisualThemeFont>>,
    #[serde(default)]
    pub decorations: Box<[VisualThemeDecoration]>,
    #[serde(default)]
    pub screens: HashMap<ImStr, VisualThemeScreen>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoundSettings {
    #[serde(default)]
    pub show_correct_answers: bool,
    #[serde(default)]
    pub background_audio: Option<QuestionMedia>,
    #[serde(default)]
    pub answer_audio: Option<QuestionMedia>,
    #[serde(default = "default_answer_time")]
    pub answer_time: u64,
    #[serde(default)]
    pub show_intermediate_results: bool,
    #[serde(default)]
    pub intro_text: ImStr,
    #[serde(default)]
    pub intro_image: Option<QuestionImage>,
}

/// A logical round/block of questions in a quiz.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThreePlusOneGroup {
    pub id: Uuid,
    pub name: ImStr,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizBlock {
    pub id: Uuid,
    pub name: ImStr,
    #[serde(default)]
    pub show_correct_answers: bool,
    #[serde(default)]
    pub background_audio: Option<QuestionMedia>,
    #[serde(default)]
    pub answer_audio: Option<QuestionMedia>,
    #[serde(default = "default_answer_time")]
    pub answer_time: u64,
    #[serde(default = "default_true")]
    pub show_intermediate_results: bool,
    #[serde(default)]
    pub intro_text: ImStr,
    #[serde(default)]
    pub intro_image: Option<QuestionImage>,
    #[serde(default = "default_round_points")]
    pub points: u32,
    #[serde(default)]
    pub three_plus_one: bool,
    #[serde(default)]
    pub blitz: bool,
    #[serde(default)]
    pub three_plus_one_groups: Vec<ThreePlusOneGroup>,
    #[serde(default)]
    pub theme_id: Option<Uuid>,
}

/// Controls how answer choices are revealed on the projector and player screens.
/// `All` shows every choice immediately; `Progressive` reveals choices one by one.
#[derive(Debug, Copy, Clone, Serialize, Deserialize)]
pub enum AnswerRevealMode {
    #[serde(rename = "all")]
    All,
    #[serde(rename = "progressive")]
    Progressive,
}

impl Default for AnswerRevealMode {
    fn default() -> Self {
        Self::All
    }
}

/// Structure of a quiz question
#[derive(Serialize, Deserialize)]
pub struct Question {
    /// The type of question and the question data
    /// flattened to the question level
    #[serde(flatten)]
    pub data: QuestionData,
    /// The text of the question
    pub text: ImStr,
    /// Optional image
    pub image: Option<QuestionImage>,
    /// Optional image shown together with the revealed correct answer.
    #[serde(default)]
    pub reveal_image: Option<QuestionImage>,
    /// Optional audio/video shown together with the revealed correct answer.
    #[serde(default)]
    pub reveal_audio: Option<QuestionMedia>,
    #[serde(default)]
    pub reveal_video: Option<QuestionMedia>,
    /// Optional explanatory text shown with the revealed correct answer.
    #[serde(default)]
    pub reveal_comment_enabled: bool,
    #[serde(default)]
    pub reveal_comment: ImStr,
    /// How long the explanatory comment remains visible after revealing the answer, in seconds.
    #[serde(default = "default_reveal_comment_duration")]
    pub reveal_comment_duration: u32,
    #[serde(default)]
    pub audio: Option<QuestionMedia>,
    #[serde(default)]
    pub video: Option<QuestionMedia>,
    /// When true, the question and answers are displayed over the question video.
    #[serde(default)]
    pub question_over_video: bool,
    /// How answer choices appear: all at once or one by one.
    #[serde(default)]
    pub answer_reveal_mode: AnswerRevealMode,
    /// The time given to answer the question
    pub answer_time: u64,
    /// The time that a bonus score will be granted within
    /// bonus score is disabled if none (ms)
    pub bonus_score_time: u32,
    /// The point scoring for the question
    pub scoring: Scoring,
    /// Optional quiz block/round identifier
    #[serde(default)]
    pub block_id: Option<Uuid>,
    #[serde(default)]
    pub three_plus_one_group_id: Option<Uuid>,
}

impl Question {
    const MAX_QUESTION_LENGTH: usize = 400;

    /// Validates the question. The error is a ready-to-show Russian sentence that says what exactly is wrong.
    pub fn validate(&self) -> Result<(), String> {
        let text_length = text_len(&self.text);

        // Question text cannot be empty
        if self.text.trim().is_empty() {
            return Err("не заполнен текст вопроса".into());
        }
        if text_length > Self::MAX_QUESTION_LENGTH {
            return Err(format!("текст вопроса длиннее {} символов (сейчас {})", Self::MAX_QUESTION_LENGTH, text_length));
        }

        if text_len(&self.reveal_comment) > 1500 {
            return Err("комментарий к правильному ответу длиннее 1500 символов".into());
        }
        if !(1..=60).contains(&self.reveal_comment_duration) {
            return Err("время показа комментария должно быть от 1 до 60 секунд".into());
        }
        if self.reveal_audio.as_ref().is_some_and(|m| !(0.0..=1.0).contains(&m.volume)) || self.reveal_video.as_ref().is_some_and(|m| !(0.0..=1.0).contains(&m.volume)) || self.audio.as_ref().is_some_and(|m| !(0.0..=1.0).contains(&m.volume)) || self.video.as_ref().is_some_and(|m| !(0.0..=1.0).contains(&m.volume)) {
            return Err("громкость аудио или видео вне диапазона от 0 до 100%".into());
        }
        self.data.validate()
    }
}

/// Structure of a question image, contains the
/// UUID of the image as well as its fit mode
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuestionMedia {
    pub uuid: MediaRef,
    #[serde(default = "default_volume")]
    pub volume: f32,
    /// Length of the audio in milliseconds. A question with music lasts as long as the music (set by the operator program).
    #[serde(default)]
    pub duration_ms: Option<u64>,
}

fn default_volume() -> f32 { 1.0 }
fn default_reveal_comment_duration() -> u32 { 5 }
fn default_answer_time() -> u64 { 15_000 }
fn default_true() -> bool { true }
fn default_round_points() -> u32 { 100 }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuestionImage {
    /// UUID from created image
    pub uuid: ImageRef,
    /// Client side image fit mode
    pub fit: ImageFit,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ImageFit {
    Contain,
    Cover,
    Width,
    Height,
}

#[derive(Deserialize, Serialize)]
pub struct AnswerValue {
    /// The actual message for the answer
    pub value: ImStr,
    /// Whether the answer is a correct one
    /// (Not sent to clients)
    #[serde(skip_serializing)]
    pub correct: bool,
}

/// Alias representing an index within an answers list
pub type AnswerIndex = usize;

/// The different types of questions and their
/// associated question data
#[derive(Serialize, Deserialize)]
#[serde(tag = "ty")]
pub enum QuestionData {
    /// Single choice question
    Single {
        /// Vec of indexes of correct answers
        answers: Box<[AnswerValue]>,
    },
    /// Multiple choice question
    Multiple {
        /// Vec of indexes of correct answers
        answers: Box<[AnswerValue]>,
        /// The number of correct answers
        correct_answers: usize,
    },
    /// True / False questions
    TrueFalse {
        /// Answer value
        /// (Not sent to clients)
        #[serde(skip_serializing)]
        answer: bool,
    },
    /// Typing question
    Typer {
        /// Collection of valid answers
        /// (Not sent to clients)
        #[serde(skip_serializing)]
        answers: Box<[ImStr]>,
        /// Whether to ignore case when marking
        #[serde(skip_serializing)]
        ignore_case: bool,
    },
}

impl QuestionData {
    const MAX_ANSWERS: usize = 8;
    const MAX_ANSWER_LENGTH: usize = 150;

    /// Validates the answers of a question; the error says what exactly is wrong.
    pub fn validate(&self) -> Result<(), String> {
        fn check_text(value: &str, number: usize) -> Result<(), String> {
            if value.trim().is_empty() {
                return Err(format!("не заполнен вариант ответа {number}"));
            }
            let length = text_len(value);
            if length > QuestionData::MAX_ANSWER_LENGTH {
                return Err(format!("вариант ответа {number} длиннее {} символов (сейчас {length})", QuestionData::MAX_ANSWER_LENGTH));
            }
            Ok(())
        }

        match self {
            QuestionData::Single { answers } | QuestionData::Multiple { answers, .. } => {
                let answers_length = answers.len();
                if answers_length == 0 {
                    return Err("нет ни одного варианта ответа".into());
                }
                if answers_length > Self::MAX_ANSWERS {
                    return Err(format!("вариантов ответа больше {}", Self::MAX_ANSWERS));
                }
                for (index, answer) in answers.iter().enumerate() {
                    check_text(&answer.value, index + 1)?;
                }
                Ok(())
            }

            QuestionData::TrueFalse { .. } => Ok(()),
            QuestionData::Typer { answers, .. } => {
                let answers_length = answers.len();
                if answers_length == 0 {
                    return Err("не указан правильный ответ".into());
                }
                if answers_length > Self::MAX_ANSWERS {
                    return Err(format!("правильных ответов больше {}", Self::MAX_ANSWERS));
                }
                for (index, answer) in answers.iter().enumerate() {
                    if answer.trim().is_empty() {
                        return Err(if index == 0 { "не заполнен основной правильный ответ".to_string() } else { format!("не заполнен дополнительный правильный ответ {index}") });
                    }
                    check_text(answer, index + 1)?;
                }
                Ok(())
            }
        }
    }
}

/// Game settings for global min/max scoring along with
/// bonus scoring amount
#[derive(Serialize, Deserialize)]
pub struct Scoring {
    /// Minimum score awarded for the longest time taken
    pub min_score: u32,
    /// Maximum score awarded for the shortest time taken
    pub max_score: u32,
    /// The amount awarded if scored within the bonus time
    pub bonus_score: u32,
}

/// Stored state for answer data including
/// the elapsed time when the answer was made
/// to calculate time scores
pub struct AnswerData {
    /// The current elapsed timer duration at the
    /// time of answering
    pub elapsed: Duration,
    /// The answer to the question
    pub answer: Answer,
}

/// The different types of answers for the different
/// question types along with the associated answer values
#[derive(Deserialize, Serialize, Clone)]
#[serde(tag = "ty")]
pub enum Answer {
    /// Answer for a single choice question
    Single {
        /// The index of the chosen answer
        answer: AnswerIndex,
        #[serde(default)]
        wager: bool,
    },
    /// Answers for a multiple choice question
    Multiple {
        /// The list of chosen answers
        answers: Box<[AnswerIndex]>,
        #[serde(default)]
        wager: bool,
    },
    /// Answer for true false questions
    TrueFalse {
        /// The boolean answer
        answer: bool,
        #[serde(default)]
        wager: bool,
    },
    /// Answer for typing questions
    Typer {
        /// The string answer
        answer: ImStr,
        #[serde(default)]
        wager: bool,
    },
}

impl Answer {
    /// Validation to ensure that a question answer is the
    /// right type of answer for the specified question type
    pub fn is_valid(&self, qt: &QuestionData) -> bool {
        matches!(
            (self, qt),
            // Both type Single
            (Self::Single { .. }, QuestionData::Single { .. })
            // Both type Multiple
                | (Self::Multiple { .. }, QuestionData::Multiple { .. })
                | (Self::TrueFalse { .. }, QuestionData::TrueFalse { .. })
                | (Self::Typer { .. }, QuestionData::Typer { .. })
        )
    }
}

/// Represents the different scores that can be
/// gained from an answer
#[derive(Serialize, Clone, Copy)]
#[serde(tag = "ty")]
pub enum Score {
    // Answer was 100% correct
    Correct { value: u32 },
    // Answer was incorrect
    Incorrect,
    // Multiple choice has some answers right
    Partial { value: u32, count: u32, total: u32 },
}

// Testing related implementations for score
#[cfg(test)]
mod score_test {
    use super::Score;
    use std::fmt::Debug;

    impl Debug for Score {
        fn fmt(&self, f: &mut core::fmt::Formatter) -> core::fmt::Result {
            match self {
                Score::Correct { value } => {
                    f.debug_struct("Correct").field("value", value).finish()
                }
                Score::Incorrect => f.write_str("Incorrect"),
                Score::Partial {
                    value,
                    count,
                    total,
                } => f
                    .debug_struct("Partial")
                    .field("value", value)
                    .field("count", count)
                    .field("total", total)
                    .finish(),
            }
        }
    }

    impl PartialEq for Score {
        fn eq(&self, other: &Self) -> bool {
            match (self, other) {
                (Score::Correct { value: value_self }, Score::Correct { value: value_other }) => {
                    value_self.eq(value_other)
                }
                (Score::Incorrect, Score::Incorrect) => true,
                (
                    Score::Partial {
                        value: value_self,
                        count: count_self,
                        total: total_self,
                    },
                    Score::Partial {
                        value: value_other,
                        count: count_other,
                        total: total_other,
                    },
                ) => {
                    value_self.eq(value_other)
                        && count_self.eq(count_other)
                        && total_self.eq(total_other)
                }
                _other => false,
            }
        }
    }

    impl Eq for Score {}
}

impl Score {
    /// Obtains the score value from the answer score
    pub fn value(&self) -> u32 {
        match self {
            Self::Correct { value } => *value,
            Self::Partial { value, .. } => *value,
            Self::Incorrect => 0,
        }
    }
}

/// More efficient collection for storing the scores of
/// each player that will be sent to the client
pub struct ScoreCollection(pub Vec<(SessionId, u32)>);

impl Serialize for ScoreCollection {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let mut map = serializer.serialize_map(Some(self.0.len()))?;

        for (key, value) in &self.0 {
            map.serialize_entry(key, value)?;
        }

        map.end()
    }
}

/// Token abstraction to store tokens as fixed length byte
/// slices rather than strings. This makes them easier to
/// compare,generate, and serialize
#[derive(PartialEq, Eq, Clone, Copy, Hash)]
pub struct GameToken([u8; GameToken::LENGTH]);

impl GameToken {
    /// Length of tokens that will be created
    const LENGTH: usize = 5;
    /// Set of chars that can be used as game tokens
    const CHARSET: &'static [u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    /// Length of the charset
    const RANGE: usize = GameToken::CHARSET.len();

    /// Randomize the current game token value using the provided `rng`
    /// source
    fn randomize<R>(&mut self, rng: &mut R)
    where
        R: Rng + ?Sized,
    {
        for at in self.0.iter_mut() {
            loop {
                // Obtain a random number
                let var = (rng.next_u32() >> (32 - 6)) as usize;

                // If the value is in the charset break the loop
                if var < Self::RANGE {
                    *at = Self::CHARSET[var];
                    break;
                }
            }
        }
    }

    /// Creates a unique random token that isn't present in the
    /// provided collect of games
    pub fn unique_token(map: &HashMap<GameToken, GameRef>) -> GameToken {
        let mut rng = rand::rng();

        let mut token = Self([0u8; Self::LENGTH]);

        loop {
            // Randomize the token
            token.randomize(&mut rng);

            // Check that the token isn't already taken
            if !map.contains_key(&token) {
                return token;
            }
        }
    }
}

/// Game tokens can be created from strings as long as they only
/// contain characters from the token charset
impl FromStr for GameToken {
    type Err = ServerError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        if s.len() != GameToken::LENGTH {
            return Err(ServerError::InvalidToken);
        }

        let bytes = s.as_bytes();

        // Handle invalid characters
        if bytes
            .iter()
            .any(|value| !GameToken::CHARSET.contains(value))
        {
            return Err(ServerError::InvalidToken);
        }

        let mut output = [0u8; GameToken::LENGTH];
        output.copy_from_slice(bytes);
        Ok(Self(output))
    }
}

impl AsRef<str> for GameToken {
    fn as_ref(&self) -> &str {
        // Safety: Game tokens are always valid utf8 so can be freely represented as &str
        unsafe { std::str::from_utf8_unchecked(&self.0) }
    }
}

impl Display for GameToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let token: &str = self.as_ref();
        f.write_str(token)
    }
}

impl Serialize for GameToken {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        // Game tokens are simply serialized as strings by casting the type
        let token: &str = self.as_ref();
        serializer.serialize_str(token)
    }
}

impl<'de> Deserialize<'de> for GameToken {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        struct GameTokenVisitor;

        impl<'de> Visitor<'de> for GameTokenVisitor {
            type Value = GameToken;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                write!(formatter, "a game token")
            }

            fn visit_str<E>(self, v: &str) -> Result<Self::Value, E>
            where
                E: serde::de::Error,
            {
                v.parse::<Self::Value>()
                    .map_err(|_| serde::de::Error::custom("Invalid token"))
            }
        }

        deserializer.deserialize_str(GameTokenVisitor)
    }
}
