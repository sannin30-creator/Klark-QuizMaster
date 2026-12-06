use crate::{
    game::{
        config::GameConfig,
        manager::Games,
        player::{GameSession, GameSessionMut},
    },
    msg::ServerEvent,
    session::{EventTarget, SessionId},
    types::{
        Answer, AnswerData, GameToken, HostAction, Image, ImStr, RemoveReason, Score, ScoreCollection,
        ServerError,
    },
};
use answer::PlayerAnswers;
use log::debug;
use player::{HostSession, PlayerSession};
use serde::Serialize;
use std::{
    ops::{Add, Sub},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{task::AbortHandle, time::sleep};
use uuid::Uuid;

mod answer;
pub mod config;
pub mod manager;
pub mod player;

/// Reference to a game behind an Arc and a RwLock
pub type GameRef = Arc<parking_lot::RwLock<Game>>;

/// Represents an active quiz
pub struct Game {
    /// The token this game is stored behind
    token: GameToken,
    /// The host session
    host: HostSession,
    /// Map of session IDs mapped to the session address
    players: Vec<PlayerSession>,
    /// Configuration for the game
    config: Arc<GameConfig>,
    /// The state of the game
    state: GameState,
    /// State restored when a force-majeure pause is released.
    paused_from: Option<GameState>,
    /// Remaining milliseconds of the delayed transition when paused.
    paused_timer_ms: Option<u64>,
    /// The index of the current question
    question_index: usize,
    /// Spawn handle for delayed tasks
    task: Option<TaskState>,
    /// Start time updated for each question
    start_time: Instant,
    /// Server-observed answer arrival order for the current question.
    answer_sequence: u32,
}

struct TaskState {
    /// Handle to the task transition state
    handle: AbortHandle,
    /// The expected instant of when the task should complete
    expected_completion_at: Instant,
}

/// Different game states
#[derive(Serialize, Clone, Copy, PartialEq, Eq)]
pub enum GameState {
    /// The game is in the lobby
    Lobby,
    /// The game is starting
    Starting,    /// Shows the rules/instructions before a phone game starts.
    PhoneRules,
    /// The game is waiting for ready from all the players
    AwaitingReady,
    /// The game is temporarily paused by the host/operator.
    Paused,
    /// The question is about to start
    PreQuestion,
    /// The game has started and is waiting for answers
    AwaitingAnswers,
    /// The questions have been marked
    Marked,
    /// A logical quiz block/round has finished
    BlockFinished,
    /// The game has finished
    Finished,
    /// The game has completely stopped
    Stopped,
}

impl GameState {
    pub fn is_joinable(&self) -> bool {
        matches!(
            self,
            GameState::Lobby | GameState::Starting | GameState::Stopped
        )
    }
}

impl Game {
    /// Creates a new game instance
    ///
    /// # Arguments
    /// * token - The token for this game
    /// * host_id - The session ID of the host player
    /// * host_addr - The event target of the host player
    /// * config - The config for the game
    pub fn new(
        token: GameToken,
        host_id: SessionId,
        host_addr: EventTarget,
        config: Arc<GameConfig>,
    ) -> Self {
        Self {
            token,
            host: HostSession::new(host_id, host_addr),
            players: Default::default(),
            config,
            state: GameState::Lobby,
            paused_from: None,
            paused_timer_ms: None,
            question_index: 0,
            task: None,
            start_time: Instant::now(),
            answer_sequence: 0,
        }
    }

    /// Creates a new delayed task to move to the next state once the provided
    /// duration has passed. This updates the timer state for clients as well
    ///
    /// # Arguments
    /// * duration - The duration to wait before moving states
    fn timed_next_state(&mut self, duration: Duration) {
        let token = self.token;

        let now = Instant::now();
        let expected_completion_at = now.add(duration);
        let handle = tokio::spawn(async move {
            sleep(duration).await;
            let game = Games::get_game(&token);
            if let Some(game) = game {
                let lock = &mut *game.write();
                lock.task = None;
                lock.next_state();
            }
        });

        self.task = Some(TaskState {
            handle: handle.abort_handle(),
            expected_completion_at,
        });

        // Send timer message with the duration time
        self.send_all(ServerEvent::Timer {
            value: duration.as_millis() as u32,
        });
    }

    /// Find a session within the game using the session ID
    /// could be a player or the host itself
    fn find_session(&self, session_id: SessionId) -> Option<GameSession<'_>> {
        if self.host.id == session_id {
            Some(GameSession::Host(&self.host))
        } else {
            self.players
                .iter()
                .find(|player| player.id == session_id)
                .map(GameSession::Player)
        }
    }
    /// Find a session within the game using the session ID
    /// could be a player or the host itself
    fn find_session_mut(&mut self, session_id: SessionId) -> Option<GameSessionMut<'_>> {
        if self.host.id == session_id {
            Some(GameSessionMut::Host(&mut self.host))
        } else {
            self.players
                .iter_mut()
                .find(|player| player.id == session_id)
                .map(GameSessionMut::Player)
        }
    }

    /// Creates a new player answers set based on the required
    /// number of question slots
    fn create_player_answers(&self) -> PlayerAnswers {
        PlayerAnswers::new(self.config.questions.len())
    }

    /// Creates a [ScoreCollection] of all the current player scores
    fn player_scores_collection(&self) -> ScoreCollection {
        let scores: Vec<(SessionId, u32)> = self
            .players
            .iter()
            .map(|player| (player.id, player.score))
            .collect();
        ScoreCollection(scores)
    }

    /// Handle resuming the game session for the player by `session_id` sends the
    /// relevant information to get the player up to speed
    pub fn resume_player(&self, session_id: SessionId) {
        let session = match self.find_session(session_id) {
            Some(value) => value,
            None => return,
        };

        let target_addr = session.addr();

        // Notify the player they have resumed a game
        target_addr.send(Arc::new(ServerEvent::ResumedGame {
            id: session_id,
            host: matches!(&session, GameSession::Host(_)),
            token: self.token,
            config: self.config.clone(),
            name: session.player().as_ref().map(|player| player.name.clone()),
        }));

        // Notify the player of all the players in the game (Including themselves)
        for player in &self.players {
            target_addr.send_owned(player.introduction_event());
        }

        // Update everyone's scores
        // (Must come before game state so that the frontend can compute finished scores)
        let scores = self.player_scores_collection();
        target_addr.send_owned(ServerEvent::Scores { scores });

        // Send the player the current game state
        target_addr.send_owned(ServerEvent::GameState { state: self.state });

        // If a timed task is actively ongoing compute the remaining time and send
        // it to the user
        if let Some(task) = self.task.as_ref() {
            let now = Instant::now();
            let duration = task.expected_completion_at.sub(now);
            target_addr.send_owned(ServerEvent::Timer {
                value: duration.as_millis() as u32,
            });
        }

        match self.state {
            // Send the current question to the player for states that depend on one
            GameState::Starting
            | GameState::AwaitingReady
            | GameState::PreQuestion
            | GameState::Marked => {
                let question = self.config.questions[self.question_index].clone();
                target_addr.send_owned(ServerEvent::Question { question });

                // Provide the answer score if the question has been scored
                // (Only for players and not the host)
                if let Some(target_player) = session.player() {
                    let answer = target_player.answers.get_answer_ref(self.question_index);
                    if let Some(score) = answer.score() {
                        target_addr.send_owned(ServerEvent::Score { score: *score });
                    }
                }
            }

            _ => {}
        }
    }

    /// Toggles the force-majeure pause. Timers are frozen and restored on resume.
    fn toggle_pause(&mut self) -> Result<(), ServerError> {
        if self.state == GameState::Paused {
            let restore = self.paused_from.take().ok_or(ServerError::UnexpectedMessage)?;
            let remaining = self.paused_timer_ms.take();
            self.state = restore;
            self.send_all(ServerEvent::GameState { state: restore });
            if let Some(ms) = remaining.filter(|v| *v > 0) {
                self.start_time = Instant::now() - Duration::from_millis(
                    self.effective_answer_time_ms().saturating_sub(ms)
                );
                let token = self.token;
                let expected_completion_at = Instant::now() + Duration::from_millis(ms);
                let handle = tokio::spawn(async move {
                    sleep(Duration::from_millis(ms)).await;
                    if let Some(game) = Games::get_game(&token) {
                        let lock = &mut *game.write();
                        lock.task = None;
                        lock.next_state();
                    }
                });
                self.task = Some(TaskState { handle: handle.abort_handle(), expected_completion_at });
                self.send_all(ServerEvent::Timer { value: ms as u32 });
            }
            return Ok(());
        }

        if matches!(self.state, GameState::Lobby | GameState::Finished | GameState::Stopped) {
            return Err(ServerError::UnexpectedMessage);
        }

        let current = self.state;
        let remaining = self.task.as_ref().map(|task| task.expected_completion_at.saturating_duration_since(Instant::now()).as_millis() as u64);
        if let Some(task) = self.task.take() { task.handle.abort(); }
        self.paused_from = Some(current);
        self.paused_timer_ms = remaining.filter(|v| *v > 0);
        self.state = GameState::Paused;
        self.send_all(ServerEvent::Timer { value: 0 });
        self.send_all(ServerEvent::GameState { state: GameState::Paused });
        Ok(())
    }

    fn emit_current_correct_answer(&self) {
        let Some(question) = self.config.questions.get(self.question_index) else { return; };
        let show_correct = question.block_id
            .and_then(|id| self.config.blocks.iter().find(|block| block.id == id).map(|block| block.show_correct_answers))
            .unwrap_or(self.config.no_block_settings.show_correct_answers);
        if !show_correct { return; }
        let correct_answers: Vec<ImStr> = match &question.data {
            crate::types::QuestionData::Single { answers } | crate::types::QuestionData::Multiple { answers, .. } => answers.iter().filter(|answer| answer.correct).map(|answer| answer.value.clone()).collect(),
            crate::types::QuestionData::TrueFalse { answer } => vec![if *answer { "Верно".into() } else { "Неверно".into() }],
            crate::types::QuestionData::Typer { answers, .. } => answers.first().cloned().into_iter().collect(),
        };
        self.send_all(ServerEvent::CurrentCorrectAnswer {
            question_text: question.text.clone(),
            correct_answers: correct_answers.into_boxed_slice(),
            reveal_image_uuid: question.reveal_image.as_ref().map(|image| image.uuid),
            reveal_comment_enabled: question.reveal_comment_enabled,
            reveal_comment: question.reveal_comment.clone(),
        });
    }

    /// Moves the game to the next state based on its current state
    fn next_state(&mut self) {
        // Cancel a delayed task if one is running
        if let Some(task_handle) = self.task.take() {
            task_handle.handle.abort();
        }

        match self.state {
            // Next state after lobby is starting
            GameState::Lobby => {
                self.set_state(GameState::Starting);
                if self.config.phone_game_mode.as_ref() == "speed" || self.config.phone_game_mode.as_ref() == "classic" {
                    // Phone games use an operator-controlled two-slide introduction.
                    // There is deliberately no automatic countdown on the title/rules slides.
                    self.send_all(ServerEvent::Timer { value: 0 });
                } else {
                    const START_DURATION: Duration = Duration::from_secs(5);
                    self.timed_next_state(START_DURATION);
                }
            }

            // Next state after starting is either the phone rules slide or the first question.
            GameState::Starting => {
                if self.config.phone_game_mode.as_ref() == "speed" || self.config.phone_game_mode.as_ref() == "classic" {
                    self.set_state(GameState::PhoneRules);
                    self.send_all(ServerEvent::Timer { value: 0 });
                } else {
                    self.question();
                }
            }

            // Next state after awaiting ready is pre question
            GameState::PhoneRules => {
                self.question();
            }

            GameState::AwaitingReady => {
                const START_DURATION: Duration = Duration::from_secs(5);
                self.set_state(GameState::PreQuestion);
                self.timed_next_state(START_DURATION);
            }

            // Next state after pre-question is awaiting answers.
            // For a video question the projector itself controls the exact
            // transition point: the answer timer starts only after the full
            // video has finished.
            GameState::PreQuestion => {
                let has_video = self.config.questions[self.question_index].video.is_some();
                if has_video {
                    // Keep the game in PreQuestion while the projector plays
                    // the video. HostAction::StartQuestionTimer will switch to
                    // AwaitingAnswers when the video emits `ended`.
                    return;
                }

                self.start_answer_timer();
            }

            // Next state after awaiting answers is marking
            GameState::AwaitingAnswers => {
                // Mobile games keep the marked/result slide on screen until the
                // operator advances. This mirrors the deliberate slide sequence
                // used by the team modes instead of racing into the next question.
                self.emit_current_correct_answer();
                self.mark_answers(true);
            }

            // Kept for resumed/legacy clients: a manually marked state still
            // advances using the same transition logic.
            GameState::Marked => {
                self.advance_after_marked();
            }

            // Host advances past the end-of-block screen
            GameState::BlockFinished => {
                if self.question_index + 1 >= self.config.questions.len() {
                    self.set_state(GameState::Finished);
                    return;
                }
                self.question_index += 1;
                self.question();
            }

            // Next state after finished is a reset game
            GameState::Finished => {
                self.reset_completely();
            }

            GameState::Paused => {}

            GameState::Stopped => {}
        }
    }

    fn emit_block_finished(&self, block_id: uuid::Uuid) {
        let block = self.config.blocks.iter().find(|block| block.id == block_id);
        let Some(block) = block else { return; };
        let mut answers = Vec::new();
        for question in self.config.questions.iter().take(self.question_index + 1) {
            if question.block_id != Some(block_id) {
                continue;
            }
            match &question.data {
                crate::types::QuestionData::Single { answers: values }
                | crate::types::QuestionData::Multiple { answers: values, .. } => {
                    answers.extend(values.iter().filter(|answer| answer.correct).map(|answer| answer.value.clone()));
                }
                crate::types::QuestionData::TrueFalse { answer } => {
                    answers.push(if *answer { "Верно".into() } else { "Неверно".into() });
                }
                crate::types::QuestionData::Typer { answers: values, .. } => {
                    if let Some(primary) = values.first() { answers.push(primary.clone()); }
                }
            }
        }
        let reveal_items = self.config.questions.iter().take(self.question_index + 1).filter(|question| question.block_id == Some(block_id)).map(|question| {
            let (options, correct_answers) = match &question.data {
                crate::types::QuestionData::Single { answers } | crate::types::QuestionData::Multiple { answers, .. } => (answers.iter().map(|a| a.value.clone()).collect::<Vec<_>>().into_boxed_slice(), answers.iter().filter(|a| a.correct).map(|a| a.value.clone()).collect::<Vec<_>>().into_boxed_slice()),
                crate::types::QuestionData::TrueFalse { answer } => (vec!["Верно".into(), "Неверно".into()].into_boxed_slice(), vec![if *answer { "Верно".into() } else { "Неверно".into() }].into_boxed_slice()),
                crate::types::QuestionData::Typer { answers, .. } => (Vec::<crate::types::ImStr>::new().into_boxed_slice(), answers.first().cloned().into_iter().collect::<Vec<_>>().into_boxed_slice()),
            };
            crate::msg::RoundRevealItem {
                question_type: match &question.data {
                    crate::types::QuestionData::Single { .. } => "Single".into(),
                    crate::types::QuestionData::Multiple { .. } => "Multiple".into(),
                    crate::types::QuestionData::TrueFalse { .. } => "TrueFalse".into(),
                    crate::types::QuestionData::Typer { .. } => "Typer".into(),
                },
                question_text: question.text.clone(),
                question_image_uuid: question.image.as_ref().map(|v| v.uuid),
                reveal_image_uuid: question.reveal_image.as_ref().map(|v| v.uuid),
                reveal_audio_uuid: question.reveal_audio.as_ref().map(|v| v.uuid),
                reveal_video_uuid: question.reveal_video.as_ref().map(|v| v.uuid),
                reveal_comment_enabled: question.reveal_comment_enabled,
                reveal_comment: question.reveal_comment.clone(),
                reveal_comment_duration: question.reveal_comment_duration,
                options,
                correct_answers,
            }
        }).collect::<Vec<_>>().into_boxed_slice();
        let display_name: ImStr = if block.three_plus_one {
            format!("{} · 3 + 1", block.name).into_boxed_str()
        } else {
            block.name.clone()
        };
        self.host.addr.send(Arc::new(ServerEvent::HostRoundReveal { name: display_name.clone(), items: reveal_items.clone() }));
        let scores = self.player_scores_collection();
        let speed_mode = self.config.phone_game_mode.as_ref() == "speed";
        let has_true_false_reveal = reveal_items.iter().any(|item| item.question_type.as_ref() == "TrueFalse");
        let show_end_answers = block.show_correct_answers && (!speed_mode || has_true_false_reveal);
        let public_reveal_items = if !show_end_answers {
            Vec::new().into_boxed_slice()
        } else if speed_mode {
            reveal_items.iter().filter(|item| item.question_type.as_ref() == "TrueFalse").cloned().collect::<Vec<_>>().into_boxed_slice()
        } else {
            reveal_items
        };
        self.send_all(ServerEvent::BlockFinished {
            name: display_name.clone(),
            show_correct_answers: show_end_answers,
            show_intermediate_results: block.show_intermediate_results,
            answers: answers.into_boxed_slice(),
            reveal_items: public_reveal_items,
            scores,
        });
    }

    /// Sends the provided server event to all the players
    /// and the host player
    ///
    /// # Arguments
    /// * event - The server event to send
    fn send_all(&self, event: ServerEvent) {
        // Wrap the message in an Arc to prevent cloning lots of heap data
        let event = Arc::new(event);

        // Send the message to all the players
        for player in &self.players {
            player.addr.send(event.clone());
        }

        // Send the message to the host
        self.host.addr.send(event);
    }

    /// Sets the current game state to the provided `state`. Emits a
    /// GameState event to all the listeners
    ///
    /// # Arguments
    /// * state - The state to set
    fn set_state(&mut self, state: GameState) {
        self.state = state;
        self.send_all(ServerEvent::GameState { state });
    }

    /// Completely resets all the game and player state to its initial values
    /// Finish the current game and keep the final scores visible to all clients.
    /// Unlike `stop`, this does not remove the game or disconnect players.
    fn finish_game(&mut self) -> Result<(), ServerError> {
        if matches!(self.state, GameState::Lobby | GameState::Finished | GameState::Stopped) {
            return Err(ServerError::UnexpectedMessage);
        }

        if let Some(task_handle) = self.task.take() {
            task_handle.handle.abort();
        }
        self.paused_from = None;
        self.paused_timer_ms = None;
        self.state = GameState::Finished;
        self.send_all(ServerEvent::GameState { state: GameState::Finished });
        Ok(())
    }

    fn reset_completely(&mut self) {
        // Clear the task handle if present
        if let Some(task_handle) = self.task.take() {
            task_handle.handle.abort();
        }

        self.question_index = 0;

        self.players.iter_mut().for_each(|player| {
            // Reset the player answers
            player.answers.reset();
            // Reset the player score
            player.score = 0;
        });

        self.set_state(GameState::Lobby);
    }

    /// Updates the current state checking if all the players are ready
    /// then if they are progresses the state to [`GameState::AwaitingAnswers`]
    fn update_ready(&mut self) {
        // Ignore if we aren't expecting ready states
        if self.state != GameState::AwaitingReady {
            return;
        }

        // Check all players are ready
        let all_ready = self.players.iter().all(|player| player.ready) && self.host.ready;
        if !all_ready {
            return;
        }

        self.next_state()
    }

    fn reset_readiness(&mut self) {
        // Reset ready states for the players
        self.players
            .iter_mut()
            .for_each(|player| player.ready = false);

        // Reset host ready state
        self.host.ready = false;
    }

    /// Provides the current question to the all the players, updating
    /// the ready state and waiting for player readiness
    fn is_blitz_block(&self, block_id: Option<uuid::Uuid>) -> bool {
        block_id
            .and_then(|id| self.config.blocks.iter().find(|b| b.id == id))
            .map(|b| b.blitz)
            .unwrap_or(false)
    }

    fn is_three_plus_one_block(&self, block_id: Option<uuid::Uuid>) -> bool {
        block_id
            .and_then(|id| self.config.blocks.iter().find(|b| b.id == id))
            .map(|b| b.three_plus_one)
            .unwrap_or(false)
    }

    fn skip_special_rounds_for_speed(&mut self) -> bool {
        if self.config.phone_game_mode.as_ref() != "speed" {
            return self.question_index < self.config.questions.len();
        }
        while self.question_index < self.config.questions.len()
            && (self.is_three_plus_one_block(self.config.questions[self.question_index].block_id) || self.is_blitz_block(self.config.questions[self.question_index].block_id))
        {
            let block_id = self.config.questions[self.question_index].block_id;
            while self.question_index < self.config.questions.len()
                && self.config.questions[self.question_index].block_id == block_id
            {
                self.question_index += 1;
            }
        }
        self.question_index < self.config.questions.len()
    }

    fn question(&mut self) {
        if !self.skip_special_rounds_for_speed() {
            self.set_state(GameState::Finished);
            return;
        }
        self.reset_readiness();
        self.answer_sequence = 0;

        // Obtain the current question
        let question = self.config.questions[self.question_index].clone();

        // Send the question contents to the clients
        self.send_all(ServerEvent::Question { question });

        // Begin awaiting for ready messages
        self.set_state(GameState::AwaitingReady);
    }

    fn effective_answer_time_ms(&self) -> u64 {
        let question = &self.config.questions[self.question_index];
        let block_time = question.block_id
            .and_then(|id| self.config.blocks.iter().find(|b| b.id == id).map(|b| b.answer_time))
            .unwrap_or(self.config.no_block_settings.answer_time);
        // A question with music lasts exactly as long as the music
        let configured = match question.audio.as_ref().and_then(|media| media.duration_ms) {
            Some(duration) if duration >= 1_000 => duration.min(1_800_000),
            _ => block_time,
        };
        if matches!(question.answer_reveal_mode, crate::types::AnswerRevealMode::Progressive) {
            configured.saturating_add(5_000)
        } else {
            configured
        }
    }

    fn start_answer_timer(&mut self) {
        if self.state != GameState::PreQuestion && self.state != GameState::AwaitingAnswers {
            return;
        }

        // Avoid restarting an already running timer.
        if self.task.is_some() {
            return;
        }

        self.set_state(GameState::AwaitingAnswers);
        self.start_time = Instant::now();

        let duration_ms = self.effective_answer_time_ms();
        self.timed_next_state(Duration::from_millis(duration_ms));
    }

    fn advance_after_marked(&mut self) {
        let current_block = self.config.questions[self.question_index].block_id;
        let mut next_index = self.question_index + 1;
        if self.config.phone_game_mode.as_ref() == "speed" {
            while next_index < self.config.questions.len()
                && (self.is_three_plus_one_block(self.config.questions[next_index].block_id) || self.is_blitz_block(self.config.questions[next_index].block_id))
            {
                let skipped_block = self.config.questions[next_index].block_id;
                while next_index < self.config.questions.len()
                    && self.config.questions[next_index].block_id == skipped_block
                {
                    next_index += 1;
                }
            }
        }
        let next_block = self.config.questions.get(next_index).and_then(|q| q.block_id);
        if current_block.is_some() && current_block != next_block {
            self.emit_block_finished(current_block.unwrap());
            self.set_state(GameState::BlockFinished);
            return;
        }

        if next_index >= self.config.questions.len() {
            self.set_state(GameState::Finished);
            return;
        }

        self.question_index = next_index;
        self.question();
    }

    /// Marks all the answers provided by players, sends the scores and
    /// moves to the marked state
    fn mark_answers(&mut self, show_marked_state: bool) {
        // Get the current question
        let question = &self.config.questions[self.question_index];

        let fixed_points = question.block_id.and_then(|id| self.config.blocks.iter().find(|b| b.id == id).map(|b| b.points));
        let speed_mode = self.config.phone_game_mode.as_ref() == "speed";
        let blitz_mode = question.block_id
            .and_then(|id| self.config.blocks.iter().find(|b| b.id == id))
            .map(|b| b.blitz)
            .unwrap_or(false)
            && !speed_mode;
        // The 3 + 1 mechanic is a round/block mechanic. It is available
        // in the non-speed flow (including classic phone, sequential and paper
        // flows). Speed/first-answer flow skips such blocks entirely.
        let classic_three_plus_one = !speed_mode
            && self.is_three_plus_one_block(question.block_id);
        let three_plus_one_indices: Vec<usize> = if classic_three_plus_one {
            let group_id = question.three_plus_one_group_id;
            self.config.questions.iter()
                .enumerate()
                .filter(|(_, q)| q.block_id == question.block_id && q.three_plus_one_group_id == group_id)
                .map(|(idx, _)| idx)
                .collect()
        } else { Vec::new() };
        let current_three_plus_one_position = three_plus_one_indices
            .iter()
            .position(|idx| *idx == self.question_index);
        // Rank only correct submissions by the order in which the server received them.
        let mut correct_orders: Vec<u32> = if speed_mode {
            self.players.iter().filter_map(|player| {
                let answer = player.answers.get_answer_ref(self.question_index);
                let order = answer.order()?;
                let question_data = &question.data;
                let raw = answer.raw_answer()?;
                if raw.is_correct(question_data) { Some(order) } else { None }
            }).collect()
        } else { Vec::new() };
        correct_orders.sort_unstable();

        let scores: Vec<(SessionId, u32)> = self
            .players
            .iter_mut()
            .map(|player| {
                let answer = player.answers.get_answer(self.question_index);
                let mut score = if speed_mode {
                    let rank = answer.order().and_then(|order| correct_orders.binary_search(&order).ok()).map(|i| (i + 1) as u32);
                    answer.mark_speed(question, fixed_points, rank)
                } else {
                    answer.mark(question, fixed_points)
                };

                let wager = match answer.raw_answer().map(|a| &a.answer) {
                    Some(Answer::Single { wager, .. }) | Some(Answer::Multiple { wager, .. }) |
                    Some(Answer::TrueFalse { wager, .. }) | Some(Answer::Typer { wager, .. }) => *wager,
                    None => false,
                };
                let is_correct = answer.raw_answer()
                    .map(|raw| raw.is_correct(&question.data))
                    .unwrap_or(false);
                let blitz_delta = if blitz_mode && wager && !is_correct {
                    -(fixed_points.unwrap_or(question.scoring.max_score) as i64)
                } else { 0 };
                if blitz_mode && wager && is_correct {
                    let extra = fixed_points.unwrap_or(question.scoring.max_score);
                    score = Score::Correct { value: score.value().saturating_add(extra) };
                }

                if classic_three_plus_one && current_three_plus_one_position == Some(2) && score.value() > 0 {
                    let all_three_correct = three_plus_one_indices.iter().take(3).all(|idx| {
                        player.answers.get_answer_ref(*idx)
                            .raw_answer()
                            .map(|raw| raw.is_correct(&self.config.questions[*idx].data))
                            .unwrap_or(false)
                    });
                    if all_three_correct {
                        let bonus = fixed_points.unwrap_or(0);
                        if bonus > 0 {
                            score = Score::Correct { value: score.value() + bonus };
                        }
                    }
                }

                if blitz_delta < 0 {
                    player.score = player.score.saturating_sub((-blitz_delta) as u32);
                } else {
                    player.score = player.score.saturating_add(blitz_delta as u32);
                }
                player.score = player.score.saturating_add(score.value());
                player.addr.send(Arc::new(ServerEvent::Score { score }));
                (player.id, player.score)
            })
            .collect();
        let scores = ScoreCollection(scores);

        // Update everyone's scores
        self.send_all(ServerEvent::Scores { scores });

        if show_marked_state {
            self.set_state(GameState::Marked);
        }
    }

    /// Obtains an image instance for the provided UUID
    ///
    /// # Arguments
    /// * uuid - The UUID of the image
    pub fn get_image(&self, uuid: Uuid) -> Option<Image> {
        self.config.images.get(&uuid).cloned()
    }

    /// Checks if the game is at its capacity
    fn is_at_capacity(&self) -> bool {
        self.players.len() >= self.config.max_players
    }

    /// Checks if a name is taken by any other players in the game
    /// (Case insensitive check)
    fn is_name_taken(&self, name: &str) -> bool {
        self.players
            .iter()
            .any(|player| player.name.eq_ignore_ascii_case(name))
    }

    /// Handles a player attempting to join this game
    ///
    /// # Arguments
    /// * id - The session ID of the joining player
    /// * addr - The player event target
    /// * name - The player desired name
    pub fn join(
        &mut self,
        id: SessionId,
        addr: EventTarget,
        name: String,
    ) -> Result<JoinedMessage, ServerError> {
        // Cannot join games that are already started or finished
        if !self.state.is_joinable() {
            return Err(ServerError::NotJoinable);
        }

        // Trim name padding
        let name = self.config.validate_name(&name)?;

        // Game already at max capacity
        if self.is_at_capacity() {
            return Err(ServerError::CapacityReached);
        }

        // Error if username is already taken
        if self.is_name_taken(name.as_ref()) {
            return Err(ServerError::UsernameTaken);
        }

        // Create the player
        let game_player = PlayerSession::new(id, addr, name, self.create_player_answers());
        self.introduce_player(&game_player);
        self.players.push(game_player);

        Ok(JoinedMessage {
            token: self.token,
            config: self.config.clone(),
        })
    }

    /// Announces a `player` to all other players in the game and all other
    /// players in the game to `player`.
    ///
    /// Used when the player first joins a game to notify everyone of
    /// each others existence
    fn introduce_player(&self, player: &PlayerSession) {
        // Message sent to existing players for this player
        let joiner_message = Arc::new(player.introduction_event());

        // Notify all players of the existence of each other
        for other_player in &self.players {
            other_player.addr.send(joiner_message.clone());
            player.addr.send_owned(other_player.introduction_event());
        }

        // Notify the player of themselves
        player.addr.send(joiner_message.clone());

        // Notify the host of the join
        self.host.addr.send(joiner_message);
    }

    /// Handles ready messages from a client by ID and updates
    /// the readiness accordingly
    ///
    /// # Arguments
    /// * id - The ID of the session that is ready
    pub fn ready(&mut self, id: SessionId) {
        if let Some(mut session) = self.find_session_mut(id) {
            session.mark_ready();
        }

        self.update_ready();
    }

    /// Handles players providing answers, validates the answer
    /// is correct and handles advancing state onces all players
    /// have answered
    ///
    /// # Arguments
    /// * id - The session ID of the answering player
    /// * answer - The answer the player provided
    /// Handles a player deliberately skipping the current question.
    pub fn skip(&mut self, id: SessionId) -> Result<(), ServerError> {
        if self.state != GameState::AwaitingAnswers {
            return Err(ServerError::UnexpectedMessage);
        }

        let elapsed = self.start_time.elapsed();
        let player = self
            .players
            .iter_mut()
            .find(|player| player.id == id)
            .ok_or(ServerError::UnknownPlayer)?;

        if player.answers.has_answer(self.question_index) {
            return Ok(());
        }

        // Store a deliberately impossible-to-score marker. It is never validated
        // against the question because this is an explicit skip action.
        self.answer_sequence += 1;
        let order = self.answer_sequence;
        player.answers.set_answer_with_order(self.question_index, AnswerData {
            elapsed,
            answer: Answer::Typer { answer: "\u{0}".into(), wager: false },
        }, Some(order));
        self.host.addr.send(Arc::new(ServerEvent::OperatorAnswer {
            id: player.id,
            name: player.name.clone(),
            question_index: self.question_index,
            answer: "Пропуск".into(),
            elapsed_ms: elapsed.as_millis() as u64,
        }));

        if self.players.iter().all(|p| p.answers.has_answer(self.question_index)) {
            self.next_state();
        }
        Ok(())
    }

    pub fn answer(&mut self, id: SessionId, answer: Answer) -> Result<(), ServerError> {
        let elapsed = self.start_time.elapsed();

        // Answers are not being accepted at the current time
        if self.state != GameState::AwaitingAnswers {
            return Err(ServerError::UnexpectedMessage);
        }

        let question = &self.config.questions[self.question_index];
        let submitted_correct = AnswerData { elapsed, answer: answer.clone() }.is_correct(&question.data);
        let already_had_correct_answer = self.players.iter().any(|player| {
            player.answers.get_answer_ref(self.question_index).raw_answer()
                .map(|raw| raw.is_correct(&question.data)).unwrap_or(false)
        });
        let reveal_correct_answer = self.config.phone_game_mode.as_ref() == "speed"
            && submitted_correct
            && !already_had_correct_answer
            && question.block_id
                .and_then(|id| self.config.blocks.iter().find(|block| block.id == id).map(|block| block.show_correct_answers))
                .unwrap_or(self.config.no_block_settings.show_correct_answers);
        let correct_answer_texts: Vec<ImStr> = match &question.data {
            crate::types::QuestionData::Single { answers } | crate::types::QuestionData::Multiple { answers, .. } => answers.iter().filter(|a| a.correct).map(|a| a.value.clone()).collect(),
            crate::types::QuestionData::TrueFalse { answer } => vec![if *answer { "Верно".into() } else { "Неверно".into() }],
            crate::types::QuestionData::Typer { answers, .. } => answers.first().cloned().into_iter().collect(),
        };
        let correct_answer_question_text = question.text.clone();

        // Find the player within the game
        let player = self
            .players
            .iter_mut()
            .find(|player| player.id == id)
            .ok_or(ServerError::UnknownPlayer)?;

        // Ensure the answer is the right type of answer
        if !answer.is_valid(&question.data) {
            return Err(ServerError::InvalidAnswer);
        }

        let operator_answer = match &answer {
            Answer::Single { answer, .. } => match &question.data {
                crate::types::QuestionData::Single { answers } | crate::types::QuestionData::Multiple { answers, .. } => answers.get(*answer).map(|v| v.value.clone()).unwrap_or_else(|| "Неизвестный вариант".into()),
                _ => "Неизвестный вариант".into(),
            },
            Answer::Multiple { answers: indexes, .. } => match &question.data {
                crate::types::QuestionData::Multiple { answers, .. } => indexes.iter().filter_map(|i| answers.get(*i).map(|v| v.value.clone())).collect::<Vec<_>>().join(", ").into(),
                _ => "Неизвестный ответ".into(),
            },
            Answer::TrueFalse { answer, .. } => if *answer { "Верно".into() } else { "Неверно".into() },
            Answer::Typer { answer, .. } => answer.clone(),
        };

        // Set the player answer
        self.answer_sequence += 1;
        let order = self.answer_sequence;
        player.answers.set_answer_with_order(self.question_index, AnswerData { elapsed, answer }, Some(order));
        self.host.addr.send(Arc::new(ServerEvent::OperatorAnswer {
            id: player.id,
            name: player.name.clone(),
            question_index: self.question_index,
            answer: operator_answer,
            elapsed_ms: elapsed.as_millis() as u64,
        }));
        if reveal_correct_answer {
            self.send_all(ServerEvent::CurrentCorrectAnswer {
                question_text: correct_answer_question_text,
                correct_answers: correct_answer_texts.into_boxed_slice(),
                reveal_image_uuid: question.reveal_image.as_ref().map(|image| image.uuid),
                reveal_comment_enabled: question.reveal_comment_enabled,
                reveal_comment: question.reveal_comment.clone(),
            });
        }

        // In mobile speed mode, the first correct response ends the answering
        // phase immediately. Scoring is applied once and the result/reveal slide
        // stays visible until the operator presses "Следующий вопрос".
        if self.config.phone_game_mode.as_ref() == "speed" && submitted_correct {
            if let Some(task) = self.task.take() { task.handle.abort(); }
            self.send_all(ServerEvent::Timer { value: 0 });
            self.mark_answers(true);
            return Ok(());
        }

        // If all the players have answered, show the marked slide and wait for the operator.

        let all_answered = self
            .players
            .iter()
            .all(|player| player.answers.has_answer(self.question_index));

        if all_answered {
            self.next_state();
        }

        Ok(())
    }

    /// Skips the current question without awarding points. This is an emergency
    /// operator action for media failures or other unexpected situations.
    fn skip_current_question(&mut self) -> Result<(), ServerError> {
        if matches!(self.state, GameState::Lobby | GameState::Starting | GameState::PhoneRules | GameState::Finished | GameState::Stopped) {
            return Err(ServerError::UnexpectedMessage);
        }
        if let Some(task) = self.task.take() { task.handle.abort(); }
        self.advance_after_marked();
        Ok(())
    }

    /// Handles player sending host actions
    ///
    /// # Arguments
    /// * id - The session ID of the player sending the action
    /// * action - The action the player sent
    pub fn host_action(&mut self, id: SessionId, action: HostAction, question_index: Option<usize>) -> Result<(), ServerError> {
        // Handle messages that aren't from the game host
        if self.host.id != id {
            return Err(ServerError::InvalidPermission);
        }

        match action {
            HostAction::Start => self.next_state(),
            HostAction::Reset => self.reset_completely(),
            HostAction::Next => self.next_state(),
            HostAction::Jump => {
                let question_index = question_index.ok_or(ServerError::UnexpectedMessage)?;
                if question_index >= self.config.questions.len() {
                    return Err(ServerError::UnexpectedMessage);
                }
                if let Some(task) = self.task.take() { task.handle.abort(); }
                self.question_index = question_index;
                self.question();
            },
            HostAction::StartQuestionTimer => {
                let question = &self.config.questions[self.question_index];
                if self.state != GameState::PreQuestion || question.video.is_none() {
                    return Err(ServerError::UnexpectedMessage);
                }
                self.start_answer_timer();
            },
            HostAction::TogglePause => self.toggle_pause()?,
            HostAction::SkipQuestion => self.skip_current_question()?,
            HostAction::Finish => self.finish_game()?,
        };

        Ok(())
    }

    /// Handles removing a player from the game, includes stopping the game when
    /// the host leaves
    ///
    /// # Arguments
    /// * id - The session ID of the player requesting the removal
    /// * target_id - The session ID of the player to remove
    /// * reason - The reason for removing the player
    pub fn remove_player(
        &mut self,
        id: SessionId,
        target_id: SessionId,
        mut reason: RemoveReason,
    ) -> Result<(), ServerError> {
        // Handle messages that aren't from the game host
        if target_id != id && self.host.id != id {
            return Err(ServerError::InvalidPermission);
        }

        // Host is removing itself (Game is stopping)
        if target_id == self.host.id {
            // Stop the game
            self.stop();
            return Ok(());
        }

        // Find the player position
        let index = self
            .players
            .iter()
            .position(|player| player.id == target_id)
            .ok_or(ServerError::UnknownPlayer)?;

        // Replace host remove reason for non hosts
        if RemoveReason::RemovedByHost == reason && id != self.host.id {
            reason = RemoveReason::Disconnected;
        }

        // Notify everyone of the kicks
        self.send_all(ServerEvent::Kicked {
            id: target_id,
            reason,
        });

        // Remove the player
        self.players.remove(index);

        self.update_ready();

        // Reset the game if everyone disconnected while in progress
        if self.state != GameState::Finished && self.players.is_empty() {
            self.reset_completely();
        }

        Ok(())
    }

    /// Handles stopping the quiz, sends remove messages to all the players,
    /// removes from the games map and sets the state to stopped
    fn stop(&mut self) {
        // Don't try and stop the game twice
        if let GameState::Stopped = &self.state {
            return;
        }

        // Remove the game from the list of games
        Games::remove_game(self.token);

        // Tell all the players they've been kicked
        for player in &self.players {
            // Send the visual kick message
            player.addr.send_owned(ServerEvent::Kicked {
                id: player.id,
                reason: RemoveReason::HostDisconnect,
            });
        }

        self.host.addr.send_owned(ServerEvent::Kicked {
            id: self.host.id,
            reason: RemoveReason::Disconnected,
        });

        self.state = GameState::Stopped;

        debug!("Game stopped: {}", self.token);
    }
}

impl Drop for Game {
    fn drop(&mut self) {
        debug!("Game dropped: {}", self.token);
    }
}

/// Message containing the connected details for a connected player
pub struct JoinedMessage {
    /// The uniquely generated game token (e.g A3DLM)
    pub token: GameToken,
    /// Copy of the game configuration to send back
    pub config: Arc<GameConfig>,
}
