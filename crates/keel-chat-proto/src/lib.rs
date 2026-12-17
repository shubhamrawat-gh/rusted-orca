//! Versioned wire types shared by native and delegated chat entry points.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const CHAT_PROTOCOL_VERSION: u16 = 1;
pub const MAX_FRAME_BYTES: usize = 1024 * 1024;

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalMode {
    #[default]
    Ask,
    AcceptEdits,
    Plan,
    FullAccess,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct EventPosition {
    pub session_id: Uuid,
    pub sequence: u64,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ChatEvent {
    pub version: u16,
    pub position: EventPosition,
    pub event: Event,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    TurnStarted {
        turn_id: Uuid,
    },
    TextDelta {
        turn_id: Uuid,
        item_id: Uuid,
        text: String,
    },
    ReasoningDelta {
        turn_id: Uuid,
        item_id: Uuid,
        text: String,
    },
    ToolCallDelta {
        turn_id: Uuid,
        index: u32,
        id: Option<String>,
        name: Option<String>,
        arguments: Option<String>,
    },
    Usage {
        turn_id: Uuid,
        input_tokens: u64,
        output_tokens: u64,
        cached_input_tokens: u64,
        estimated_cost_usd_micros: Option<u64>,
    },
    TurnError {
        turn_id: Uuid,
        message: String,
    },
    TurnEnded {
        turn_id: Uuid,
        outcome: TurnOutcome,
    },
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnOutcome {
    Completed,
    Cancelled,
    Failed,
}
