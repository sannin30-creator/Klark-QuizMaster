use crate::types::{Answer, AnswerData, AnswerValue, ImStr, Question, QuestionData, Score};

/// Structure storing the player answers. Fixed length to
/// the total number of questions in the game
pub struct PlayerAnswers {
    /// The actual player answers
    values: Box<[PlayerAnswer]>,
}

impl PlayerAnswers {
    /// Creates a new player answers structure of the
    /// provided length
    ///
    /// # Arguments
    /// * length - The length of the answers
    pub fn new(length: usize) -> Self {
        // Create all the answers collecting into the boxed slice
        let values: Box<[PlayerAnswer]> = (0..length).map(|_| PlayerAnswer::default()).collect();
        Self { values }
    }

    /// Resets the state of each player answer replacing the
    /// score and answer data with None
    pub fn reset(&mut self) {
        self.values.iter_mut().for_each(|value| {
            value.data = None;
            value.score = None;
            value.order = None;
        })
    }

    /// Sets the player answer at the provided index to the
    /// provided value
    ///
    /// # Arguments
    /// * index - The index of the answer within the values array
    /// * answer - The answer to set the value to
    pub fn set_answer(&mut self, index: usize, answer: AnswerData) {
        self.set_answer_with_order(index, answer, None);
    }

    /// Stores an answer and the server-observed arrival order.
    pub fn set_answer_with_order(&mut self, index: usize, answer: AnswerData, order: Option<u32>) {
        debug_assert!(index < self.values.len());
        self.values[index].data = Some(answer);
        self.values[index].order = order;
    }

    /// Provides mutable access to the player answer at the provided
    /// index
    ///
    /// # Arguments
    /// * index - The index of the answer within the values array
    pub fn get_answer(&mut self, index: usize) -> &mut PlayerAnswer {
        debug_assert!(index < self.values.len());
        &mut self.values[index]
    }

    /// Provides a borrow to the player answer at the provided
    /// index
    ///
    /// # Arguments
    /// * index - The index of the answer within the values array
    pub fn get_answer_ref(&self, index: usize) -> &PlayerAnswer {
        debug_assert!(index < self.values.len());
        &self.values[index]
    }

    /// Checks if theres an answer stored at the provided index
    ///
    /// # Arguments
    /// * index - The index of the answer within the values array
    pub fn has_answer(&self, index: usize) -> bool {
        debug_assert!(index < self.values.len());
        self.values[index].data.is_some()
    }
}

/// Structure storing a player answer and the score provided
/// for it
#[derive(Default)]
pub struct PlayerAnswer {
    /// The answer provided by the player
    data: Option<AnswerData>,
    /// The score provided by the server
    score: Option<Score>,
    /// Arrival order for speed phone mode.
    order: Option<u32>,
}

impl AnswerData {
    pub fn is_correct(&self, question: &QuestionData) -> bool {
        match (&self.answer, question) {
            (Answer::Single { answer, .. }, QuestionData::Single { answers }) => answers.get(*answer).map(|v| v.correct).unwrap_or(false),
            (Answer::Multiple { answers: indexes, .. }, QuestionData::Multiple { answers, .. }) => {
                let expected = answers.iter().filter(|v| v.correct).count();
                !indexes.is_empty() && indexes.len() == expected && indexes.iter().all(|i| answers.get(*i).map(|v| v.correct).unwrap_or(false))
            }
            (Answer::TrueFalse { answer, .. }, QuestionData::TrueFalse { answer: actual }) => answer == actual,
            (Answer::Typer { answer, .. }, QuestionData::Typer { answers, ignore_case }) => {
                answers.iter().any(|expected| answers_match(answer, expected, *ignore_case))
            }
            _ => false,
        }
    }
}


/// Local, deterministic answer matching for text-entry questions.
/// Accepts harmless formatting differences, reordered phrase words, common
/// numeric-word equivalents, and a conservative number of spelling typos.
fn answers_match(input: &str, expected: &str, ignore_case: bool) -> bool {
    let input = normalize_answer(input, ignore_case);
    let expected = normalize_answer(expected, ignore_case);
    if input.is_empty() || expected.is_empty() { return input == expected; }
    if input == expected { return true; }

    // For a full personal name, surname alone is accepted. The first name alone
    // is deliberately not accepted. This rule only applies to exactly two-word
    // expected names and requires an exact surname match (no fuzzy surname match).
    let input_words: Vec<&str> = input.split_whitespace().collect();
    let expected_words: Vec<&str> = expected.split_whitespace().collect();
    if input_words.len() == 1 && expected_words.len() == 2 && input_words[0] == expected_words[1] {
        return true;
    }

    if let (Some(input_number), Some(expected_number)) = (canonical_number(&input), canonical_number(&expected)) {
        if input_number == expected_number { return true; }
    }

    let mut left: Vec<&str> = input.split_whitespace().collect();
    let mut right: Vec<&str> = expected.split_whitespace().collect();
    if left.len() != right.len() { return false; }
    left.sort_unstable();
    right.sort_unstable();
    left.iter().zip(right.iter()).all(|(a, b)| word_close(a, b))
}

fn normalize_answer(value: &str, ignore_case: bool) -> String {
    let value = value.trim().replace('ё', "е").replace('Ё', "Е");
    let value = value.split_whitespace().collect::<Vec<_>>().join(" ");
    if ignore_case { value.to_lowercase() } else { value }
}

fn canonical_number(value: &str) -> Option<i64> {
    if let Ok(number) = value.replace(',', ".").parse::<f64>() {
        if number.is_finite() && number.fract() == 0.0 && number >= i64::MIN as f64 && number <= i64::MAX as f64 {
            return Some(number as i64);
        }
    }
    let word = value.to_lowercase().replace('ё', "е");
    let words = [
        ("ноль",0), ("нуль",0), ("один",1), ("одна",1), ("одно",1), ("два",2), ("две",2),
        ("три",3), ("четыре",4), ("пять",5), ("шесть",6), ("семь",7), ("восемь",8), ("девять",9),
        ("десять",10), ("одиннадцать",11), ("двенадцать",12), ("тринадцать",13), ("четырнадцать",14),
        ("пятнадцать",15), ("шестнадцать",16), ("семнадцать",17), ("восемнадцать",18), ("девятнадцать",19),
        ("двадцать",20), ("тридцать",30), ("сорок",40), ("пятьдесят",50), ("шестьдесят",60),
        ("семьдесят",70), ("восемьдесят",80), ("девяносто",90), ("сто",100), ("двести",200),
        ("триста",300), ("четыреста",400), ("пятьсот",500), ("шестьсот",600), ("семьсот",700),
        ("восемьсот",800), ("девятьсот",900),
    ];
    let parts: Vec<&str> = word.split_whitespace().collect();
    if parts.is_empty() || parts.len() > 3 { return None; }
    let mut total = 0i64;
    for part in parts {
        if let Some((_, n)) = words.iter().find(|(w, _)| *w == part) { total += *n; }
        else { return None; }
    }
    Some(total)
}

fn word_close(a: &str, b: &str) -> bool {
    if a == b { return true; }
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    let max_len = ac.len().max(bc.len());
    if max_len < 4 { return false; }
    let limit = if max_len >= 9 { 2 } else { 1 };
    let mut prev: Vec<usize> = (0..=bc.len()).collect();
    for (i, ca) in ac.iter().enumerate() {
        let mut curr = vec![i + 1; bc.len() + 1];
        for (j, cb) in bc.iter().enumerate() {
            curr[j + 1] = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + usize::from(ca != cb));
        }
        if curr.iter().min().copied().unwrap_or(usize::MAX) > limit { return false; }
        prev = curr;
    }
    prev[bc.len()] <= limit
}

impl PlayerAnswer {
    /// Marks the current question updating the stored score
    /// and returns the score
    ///
    /// # Arguments
    /// * question - The question to mark this answer against
    pub fn mark(&mut self, question: &Question, fixed_points: Option<u32>) -> Score {
        let score = self.mark_impl(question, fixed_points);
        self.score = Some(score);
        score
    }

    /// Get the current score value if the answer has been scored
    pub fn order(&self) -> Option<u32> { self.order }

    pub fn raw_answer(&self) -> Option<&AnswerData> { self.data.as_ref() }

    pub fn score(&self) -> Option<&Score> {
        self.score.as_ref()
    }

    /// Marks an answer for phone speed mode. Correct submissions receive
    /// 100%, 50%, 25%, ... of the fixed question value according to arrival order.
    pub fn mark_speed(&mut self, question: &Question, fixed_points: Option<u32>, correct_rank: Option<u32>) -> Score {
        let rank = match correct_rank { Some(v) => v, None => return Score::Incorrect };
        let base = fixed_points.unwrap_or(question.scoring.max_score);
        let value = ((base as f64) / 2_f64.powi(rank.saturating_sub(1) as i32)).round() as u32;
        let score = self.mark_impl(question, Some(value));
        score
    }

    /// Marking implementation which marks the current answer
    /// using the provided question as the correct answers.
    ///
    /// # Arguments
    /// * question - The question to mark this answer against
    fn mark_impl(&self, question: &Question, fixed_points: Option<u32>) -> Score {
        let answer = match &self.data {
            Some(value) => value,
            None => return Score::Incorrect,
        };

        let elapsed_ms = answer.elapsed.as_millis() as u32;
        let is_bonus = elapsed_ms <= question.bonus_score_time;

        // Calculate the % amount between the min and max answer times
        let answer_time_percent = 1.0 - ((elapsed_ms as f32) / (question.answer_time as f32));

        let scoring = &question.scoring;

        // A round can override the question scoring with a fixed value.
        // Otherwise retain the original time-based scoring.
        let mut base_score = if let Some(points) = fixed_points {
            points
        } else {
            scoring.min_score
                + ((scoring.max_score - scoring.min_score) as f32 * answer_time_percent) as u32
        };

        if fixed_points.is_none() && is_bonus {
            base_score += scoring.bonus_score;
        }

        use Answer as A;
        use QuestionData as Q;

        match (&answer.answer, &question.data) {
            (A::Single { answer, .. }, Q::Single { answers, .. }) => {
                Self::mark_single(*answer, answers, base_score)
            }
            (A::Multiple { answers: indexes, .. }, Q::Multiple { answers, .. }) => {
                Self::mark_multiple(indexes, answers, base_score)
            }
            (A::TrueFalse { answer, .. }, Q::TrueFalse { answer: actual }) => {
                Self::mark_bool(*answer, *actual, base_score)
            }
            (
                A::Typer { answer, .. },
                Q::Typer {
                    answers,
                    ignore_case,
                },
            ) => Self::mark_typer(answer, answers, *ignore_case, base_score),
            // Mismatched types shouldn't be possible but
            // will be marked as incorrect
            _ => Score::Incorrect,
        }
    }

    /// Marks a single choice question
    ///
    /// # Arguments
    /// * answer - The index of the users answer
    /// * answers - The answers for the question
    /// * base_score - The base score for correct answers
    fn mark_single(answer: usize, answers: &[AnswerValue], base_score: u32) -> Score {
        let is_valid = answers
            .get(answer)
            .map(|value| value.correct)
            .unwrap_or(false);
        if is_valid {
            Score::Correct { value: base_score }
        } else {
            Score::Incorrect
        }
    }

    /// Marks a multiple choice question
    ///
    /// # Arguments
    /// * indexes - The indexes of the answers the player chose
    /// * answers - The answers for the question
    /// * base_score - The base score for correct answers
    fn mark_multiple(indexes: &[usize], answers: &[AnswerValue], base_score: u32) -> Score {
        let count_answers = indexes.len();

        // The total number of actual correct answers
        let count_expected = answers.iter().filter(|value| value.correct).count();

        // Didn't provide enough answer or provided too many
        if count_answers < 1 || count_answers > count_expected {
            return Score::Incorrect;
        }

        // Count the number of provided correct answers
        let count_correct = indexes
            .iter()
            .filter_map(|index| answers.get(*index))
            .filter(|value| value.correct)
            .count();

        if count_correct < 1 {
            Score::Incorrect
        } else if count_correct == count_expected {
            Score::Correct { value: base_score }
        } else {
            // % correct out of total answers
            let percent = count_correct as f32 / count_expected as f32;
            let score = ((base_score as f32) * percent).round() as u32;
            Score::Partial {
                value: score,
                count: count_correct as u32,
                total: count_expected as u32,
            }
        }
    }

    /// Marks a True / False boolean question
    ///
    /// # Arguments
    /// * answer - The boolean answer the player chose
    /// * actual - The correct answer for the question
    /// * base_score - The base score for correct answers
    fn mark_bool(answer: bool, actual: bool, base_score: u32) -> Score {
        if answer == actual {
            Score::Correct { value: base_score }
        } else {
            Score::Incorrect
        }
    }

    /// Marks a typing question
    ///
    /// # Arguments
    /// * answer - The player typed answer
    /// * answers - The question valid answers
    /// * ignore_case - Whether to ignore case when matching
    /// * base_score - The base score for correct answers
    fn mark_typer(answer: &str, answers: &[ImStr], ignore_case: bool, base_score: u32) -> Score {
        // Trim extra whitespace
        let answer = answer.trim();

        let equal_fn = if ignore_case {
            str::eq_ignore_ascii_case
        } else {
            str::eq
        };

        let correct = answers.iter().any(|value| equal_fn(answer, value));

        if correct {
            Score::Correct { value: base_score }
        } else {
            Score::Incorrect
        }
    }
}

#[cfg(test)]
mod test {
    use super::PlayerAnswer;
    use crate::types::{AnswerValue, Score};

    pub const TEST_CORRECT_SCORE: u32 = 100;

    #[test]
    fn test_mark_single_correct() {
        let answers = &[
            AnswerValue {
                value: "Test".into(),
                correct: true,
            },
            AnswerValue {
                value: "Test".into(),
                correct: false,
            },
        ];

        let score = PlayerAnswer::mark_single(0, answers, TEST_CORRECT_SCORE);
        let expected = Score::Correct {
            value: TEST_CORRECT_SCORE,
        };
        assert_eq!(score, expected);
    }

    #[test]
    fn test_mark_single_incorrect() {
        let answers = &[
            AnswerValue {
                value: "Test".into(),
                correct: true,
            },
            AnswerValue {
                value: "Test".into(),
                correct: false,
            },
        ];

        let score = PlayerAnswer::mark_single(1, answers, TEST_CORRECT_SCORE);
        let expected = Score::Incorrect;

        assert_eq!(score, expected);
    }

    #[test]
    fn test_mark_multiple_correct() {
        let answers = &[
            AnswerValue {
                value: "Test".into(),
                correct: true,
            },
            AnswerValue {
                value: "Test".into(),
                correct: false,
            },
            AnswerValue {
                value: "Test".into(),
                correct: true,
            },
            AnswerValue {
                value: "Test".into(),
                correct: false,
            },
        ];

        let score = PlayerAnswer::mark_multiple(&[0, 2], answers, TEST_CORRECT_SCORE);
        let expected = Score::Correct {
            value: TEST_CORRECT_SCORE,
        };

        assert_eq!(score, expected);
    }

    #[test]
    fn test_mark_multiple_partial() {
        let answers = &[
            AnswerValue {
                value: "Test".into(),
                correct: true,
            },
            AnswerValue {
                value: "Test".into(),
                correct: false,
            },
            AnswerValue {
                value: "Test".into(),
                correct: true,
            },
            AnswerValue {
                value: "Test".into(),
                correct: false,
            },
        ];

        let score = PlayerAnswer::mark_multiple(&[1, 2], answers, TEST_CORRECT_SCORE);
        let expected = Score::Partial {
            value: TEST_CORRECT_SCORE / 2,
            count: 1,
            total: 2,
        };

        assert_eq!(score, expected);
    }

    #[test]
    fn test_mark_multiple_incorrect() {
        let answers = &[
            AnswerValue {
                value: "Test".into(),
                correct: true,
            },
            AnswerValue {
                value: "Test".into(),
                correct: false,
            },
            AnswerValue {
                value: "Test".into(),
                correct: true,
            },
            AnswerValue {
                value: "Test".into(),
                correct: false,
            },
        ];

        let score = PlayerAnswer::mark_multiple(&[1, 3], answers, TEST_CORRECT_SCORE);
        let expected = Score::Incorrect;

        assert_eq!(score, expected);
    }

    #[test]
    fn test_mark_bool_correct() {
        let score = PlayerAnswer::mark_bool(true, true, TEST_CORRECT_SCORE);
        let expected = Score::Correct {
            value: TEST_CORRECT_SCORE,
        };

        assert_eq!(score, expected);
    }

    #[test]
    fn test_mark_bool_incorrect() {
        let score = PlayerAnswer::mark_bool(true, false, TEST_CORRECT_SCORE);
        let expected = Score::Incorrect;

        assert_eq!(score, expected);
    }

    #[test]
    fn test_mark_typer_correct_case_sensitive() {
        let score = PlayerAnswer::mark_typer(
            "Test",
            &["Test".into(), "Test 1".into(), "Test 2".into()],
            false,
            TEST_CORRECT_SCORE,
        );
        let expected = Score::Correct {
            value: TEST_CORRECT_SCORE,
        };

        assert_eq!(score, expected);
    }

    #[test]
    fn test_mark_typer_correct_case_insensitive() {
        let score = PlayerAnswer::mark_typer(
            "test",
            &["Test".into(), "Test 1".into(), "Test 2".into()],
            true,
            TEST_CORRECT_SCORE,
        );
        let expected = Score::Correct {
            value: TEST_CORRECT_SCORE,
        };

        assert_eq!(score, expected);
    }

    #[test]
    fn test_mark_typer_incorrect_case_sensitive() {
        let score = PlayerAnswer::mark_typer(
            "test",
            &["Test".into(), "Test 1".into(), "Test 2".into()],
            false,
            TEST_CORRECT_SCORE,
        );
        let expected = Score::Incorrect;

        assert_eq!(score, expected);
    }

    #[test]
    fn test_mark_typer_incorrect_case_insensitive() {
        let score = PlayerAnswer::mark_typer(
            "test 5",
            &["Test".into(), "Test 1".into(), "Test 2".into()],
            true,
            TEST_CORRECT_SCORE,
        );
        let expected = Score::Incorrect;

        assert_eq!(score, expected);
    }

    #[test]
    fn automatic_text_matching_handles_typos_reordered_words_and_numbers() {
        use super::answers_match;
        assert!(answers_match("искуство", "искусство", true));
        assert!(answers_match("Толстой Лев", "Лев Толстой", true));
        assert!(answers_match("9", "девять", true));
        assert!(answers_match("ДВЕНАДЦАТЬ", "12", true));
        assert!(!answers_match("кот", "кит", true));
        assert!(answers_match("Толстой", "Лев Толстой", true));
        assert!(!answers_match("Лев", "Лев Толстой", true));
    }

}
