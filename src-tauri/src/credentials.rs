use keyring::{Entry, Error as KeyringError};

const SERVICE_NAME: &str = "com.camello.vox";
const API_KEY_USERNAME: &str = "openai-api-key";
const MAX_API_KEY_BYTES: usize = 2048;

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

    if !api_key.is_ascii() || api_key.chars().any(char::is_control) {
        return Err("OpenAI API key contains invalid characters.".into());
    }

    Ok(api_key)
}

/// Stores the API key in the operating system's secure credential store.
///
/// The secret is never returned to the frontend.
#[tauri::command]
pub fn save_openai_api_key(api_key: String) -> Result<(), String> {
    let validated_key = validate_api_key(&api_key)?;
    let entry = api_key_entry()?;

    entry
        .set_password(validated_key)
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
    fn rejects_non_ascii_characters() {
        assert!(validate_api_key("sk-test-🔑").is_err());
    }
}
