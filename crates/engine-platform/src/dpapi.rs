//! Native Windows CurrentUser DPAPI sealing/unsealing via `crypt32.dll`,
//! avoiding `.NET` / `powershell.exe` startup overhead while remaining wire-compatible
//! with `System.Security.Cryptography.ProtectedData`.

#[cfg(windows)]
pub fn dpapi_protect(plaintext: &[u8]) -> Option<String> {
    use std::ptr;

    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let mut input_bytes = plaintext.to_vec();
    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(input_bytes.len()).ok()?,
        pbData: if input_bytes.is_empty() {
            ptr::null_mut()
        } else {
            input_bytes.as_mut_ptr()
        },
    };
    let mut output = CRYPT_INTEGER_BLOB::default();

    // SAFETY: `input` points to `input_bytes` for the duration of the call and
    // `output` receives a CryptProtectData-allocated buffer freed via `LocalFree`.
    let ok = unsafe {
        CryptProtectData(
            &input,
            ptr::null(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 {
        return None;
    }

    let encoded = if output.pbData.is_null() || output.cbData == 0 {
        String::new()
    } else {
        // SAFETY: `CryptProtectData` succeeded and populated `pbData` with `cbData` bytes.
        let slice = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) };
        STANDARD.encode(slice)
    };

    if !output.pbData.is_null() {
        // SAFETY: `output.pbData` was allocated by `CryptProtectData` and must be freed with `LocalFree`.
        unsafe {
            LocalFree(output.pbData.cast());
        }
    }

    (!encoded.is_empty()).then_some(encoded)
}

#[cfg(windows)]
pub fn dpapi_unprotect(b64: &str) -> Option<Vec<u8>> {
    use std::ptr;

    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let mut decoded = STANDARD.decode(b64.trim()).ok()?;
    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(decoded.len()).ok()?,
        pbData: if decoded.is_empty() {
            ptr::null_mut()
        } else {
            decoded.as_mut_ptr()
        },
    };
    let mut output = CRYPT_INTEGER_BLOB::default();

    // SAFETY: `input` points to `decoded` for the duration of the call and `output`
    // receives a CryptUnprotectData-allocated buffer freed via `LocalFree`.
    let ok = unsafe {
        CryptUnprotectData(
            &input,
            ptr::null_mut(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 {
        return None;
    }

    let bytes = if output.pbData.is_null() || output.cbData == 0 {
        Vec::new()
    } else {
        // SAFETY: `CryptUnprotectData` succeeded and populated `pbData` with `cbData` bytes.
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec()
    };

    if !output.pbData.is_null() {
        // SAFETY: `output.pbData` was allocated by `CryptUnprotectData` and must be freed with `LocalFree`.
        unsafe {
            LocalFree(output.pbData.cast());
        }
    }

    Some(bytes)
}

#[cfg(not(windows))]
pub fn dpapi_protect(_plaintext: &[u8]) -> Option<String> {
    None
}

#[cfg(not(windows))]
pub fn dpapi_unprotect(_b64: &str) -> Option<Vec<u8>> {
    None
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn native_dpapi_round_trips_secret_bytes() {
        let secret = b"sk-keel-test-token-1234567890";
        let sealed = dpapi_protect(secret).expect("dpapi protect");
        assert!(!sealed.is_empty());
        let unsealed = dpapi_unprotect(&sealed).expect("dpapi unprotect");
        assert_eq!(unsealed, secret);
    }
}
