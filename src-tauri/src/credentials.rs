use std::time::Duration;

use keyring::{Entry, Error as KeyringError};
use reqwest::{Client, StatusCode};
use serde_json::Value;

const SERVICE_NAME: &str = "io.github.vaibh0729.vox";
const API_KEY_USERNAME: &str = "openai-api-key";
const MAX_API_KEY_BYTES: usize = 2048;
const OPENAI_MODELS_URL: &str = "https://api.openai.com/v1/models";

fn api_key_entry() -> Result<Entry, String> {
    Entry::new(SERVICE_NAME, API_KEY_USERNAME)
        .map_err(|error| format!("Could not access Windows Credential Manager: {error}"))
}

fn validate_api_key(api_key: &str) -> Result<&str, String> {
    let api_key = api_key.trim();

    if api_key.is_empty() {
        return Err("OpenAI API key cannot be empty.".into());
    }

    if api_key.len() > MAX_API_KEY_BYTES {
        return Err("OpenAI API key exceeds the supported length.".into());
    }

    if !api_key.is_ascii() || api_key.chars().any(|ch| ch.is_control() || ch.is_whitespace()) {
        return Err("OpenAI API key contains invalid characters or whitespace.".into());
    }

    Ok(api_key)
}

fn interpret_key_verification_response(status: StatusCode, body: &str) -> Result<(), String> {
    if status.is_success() {
        return Ok(());
    }

    let parsed: Option<Value> = serde_json::from_str(body).ok();
    let code = parsed
        .as_ref()
        .and_then(|v| v.get("error"))
        .and_then(|e| e.get("code"))
        .and_then(Value::as_str)
        .unwrap_or("");

    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN || code == "invalid_api_key" {
        return Err("That OpenAI API key is invalid or revoked. Nothing was saved.".into());
    }
    if code == "insufficient_quota" || status.as_u16() == 402 {
        return Err("This OpenAI API key has no remaining credits or quota. Check your OpenAI billing; nothing was saved.".into());
    }
    if status == StatusCode::TOO_MANY_REQUESTS {
        return Err("OpenAI rate limit or quota reached while verifying this key. Please try again shortly.".into());
    }

    Err(format!(
        "OpenAI could not verify this API key (HTTP {status}). Nothing was saved."
    ))
}

async fn verify_openai_api_key(api_key: &str) -> Result<(), String> {
    let client = Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|error| format!("Could not initialize network client: {error}"))?;

    let response = client
        .get(OPENAI_MODELS_URL)
        .bearer_auth(api_key)
        .send()
        .await
        .map_err(|_| {
            "Could not reach OpenAI to verify your API key. Check your internet connection and try again."
                .to_string()
        })?;

    let status = response.status();
    let body = response.text().await.unwrap_or_default();
    interpret_key_verification_response(status, &body)
}

/// Checks whether the device can reach OpenAI over HTTPS.
#[tauri::command]
pub async fn check_internet_connection() -> bool {
    let Ok(client) = Client::builder().timeout(Duration::from_secs(3)).build() else {
        return false;
    };
    client.head(OPENAI_MODELS_URL).send().await.is_ok()
}

/// Verifies and stores the API key in the operating system's secure credential store.
///
/// The secret is never returned to the frontend.
#[tauri::command]
pub async fn save_openai_api_key(api_key: String) -> Result<(), String> {
    let validated_key = validate_api_key(&api_key)?.to_string();
    verify_openai_api_key(&validated_key).await?;

    let entry = api_key_entry()?;
    entry
        .set_password(&validated_key)
        .map_err(|error| format!("Could not securely save the OpenAI API key: {error}"))
}

/// Returns whether an API key exists without exposing the key itself.
#[tauri::command]
pub fn has_openai_api_key() -> Result<bool, String> {
    let entry = api_key_entry()?;

    match entry.get_password() {
        Ok(api_key) => Ok(!api_key.trim().is_empty()),
        Err(KeyringError::NoEntry) => Ok(false),
        Err(error) => Err(format!(
            "Could not check the stored OpenAI API key: {error}"
        )),
    }
}

/// Deletes the saved API key.
#[tauri::command]
pub fn delete_openai_api_key() -> Result<(), String> {
    let entry = api_key_entry()?;

    match entry.delete_credential() {
        Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
        Err(error) => Err(format!(
            "Could not delete the stored OpenAI API key: {error}"
        )),
    }
}

/// Internal Rust-only accessor for the transcription client.
///
/// This function is deliberately not a Tauri command.
pub(crate) fn load_openai_api_key() -> Result<String, String> {
    let entry = api_key_entry()?;

    match entry.get_password() {
        Ok(api_key) if !api_key.trim().is_empty() => Ok(api_key),
        Ok(_) | Err(KeyringError::NoEntry) => Err("OpenAI API key has not been configured.".into()),
        Err(error) => Err(format!("Could not retrieve the OpenAI API key: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_empty_api_keys() {
        assert!(validate_api_key("").is_err());
        assert!(validate_api_key("   ").is_err());
    }

    #[test]
    fn accepts_nonempty_api_keys_without_assuming_a_prefix() {
        assert_eq!(
            validate_api_key("sk-test-placeholder").unwrap(),
            "sk-test-placeholder"
        );
    }

    #[test]
    fn trims_surrounding_whitespace() {
        assert_eq!(
            validate_api_key("  sk-test-placeholder  ").unwrap(),
            "sk-test-placeholder"
        );
    }

    #[test]
    fn rejects_control_characters() {
        assert!(validate_api_key("sk-test\ninvalid").is_err());
    }

    #[test]
    fn rejects_internal_whitespace_and_non_ascii() {
        assert!(validate_api_key("sk-test-🔑").is_err());
        assert!(validate_api_key("sk-test invalid").is_err());
        assert!(validate_api_key("sk-test\tinvalid").is_err());
    }

    #[test]
    fn interprets_openai_key_verification_responses() {
        assert!(interpret_key_verification_response(StatusCode::OK, "{}").is_ok());

        let invalid = interpret_key_verification_response(
            StatusCode::UNAUTHORIZED,
            r#"{"error":{"code":"invalid_api_key","message":"Incorrect API key"}}"#,
        );
        assert!(invalid.unwrap_err().contains("invalid or revoked"));

        let quota = interpret_key_verification_response(
            StatusCode::TOO_MANY_REQUESTS,
            r#"{"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}"#,
        );
        assert!(quota.unwrap_err().contains("no remaining credits"));

        let server_err =
            interpret_key_verification_response(StatusCode::INTERNAL_SERVER_ERROR, "");
        assert!(server_err.unwrap_err().contains("HTTP 500"));
    }
}
