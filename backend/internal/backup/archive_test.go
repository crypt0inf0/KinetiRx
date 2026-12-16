package backup

import (
	"bytes"
	"errors"
	"testing"
)

func TestEncryptArchiveRoundTrip(t *testing.T) {
	key := bytes.Repeat([]byte{0x42}, 32)
	plain := append(bytes.Repeat([]byte("patient-record-"), archiveChunkSize/15+1), []byte("end")...)

	var encrypted bytes.Buffer
	if err := EncryptArchive(&encrypted, bytes.NewReader(plain), key); err != nil {
		t.Fatalf("EncryptArchive() error = %v", err)
	}
	if bytes.Contains(encrypted.Bytes(), []byte("patient-record")) {
		t.Fatal("encrypted archive contains plaintext")
	}

	var decrypted bytes.Buffer
	if err := DecryptArchive(&decrypted, bytes.NewReader(encrypted.Bytes()), key); err != nil {
		t.Fatalf("DecryptArchive() error = %v", err)
	}
	if !bytes.Equal(decrypted.Bytes(), plain) {
		t.Fatal("decrypted archive does not match the source")
	}
}

func TestDecryptArchiveRejectsWrongKeyAndCorruption(t *testing.T) {
	key := bytes.Repeat([]byte{0x19}, 32)
	var encrypted bytes.Buffer
	if err := EncryptArchive(&encrypted, bytes.NewBufferString("sensitive"), key); err != nil {
		t.Fatalf("EncryptArchive() error = %v", err)
	}

	wrongKey := bytes.Repeat([]byte{0x20}, 32)
	if err := DecryptArchive(&bytes.Buffer{}, bytes.NewReader(encrypted.Bytes()), wrongKey); !errors.Is(err, errInvalidArchive) {
		t.Fatalf("wrong key error = %v, want invalid archive", err)
	}

	corrupt := append([]byte(nil), encrypted.Bytes()...)
	corrupt[len(corrupt)-1] ^= 0xff
	if err := DecryptArchive(&bytes.Buffer{}, bytes.NewReader(corrupt), key); !errors.Is(err, errInvalidArchive) {
		t.Fatalf("corrupt archive error = %v, want invalid archive", err)
	}

	truncated := encrypted.Bytes()[:encrypted.Len()-1]
	if err := DecryptArchive(&bytes.Buffer{}, bytes.NewReader(truncated), key); !errors.Is(err, errInvalidArchive) {
		t.Fatalf("truncated archive error = %v, want invalid archive", err)
	}
}
