package backup

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

const (
	archiveMagic     = "KRXBAK01"
	archiveHeaderLen = 16
	archiveChunkSize = 64 * 1024
)

var errInvalidArchive = errors.New("invalid or incomplete encrypted backup file")

// EncryptArchive writes a versioned, chunk-authenticated AES-256-GCM archive
// without loading the complete database dump into memory.
func EncryptArchive(dst io.Writer, src io.Reader, key []byte) error {
	gcm, err := newArchiveAEAD(key)
	if err != nil {
		return err
	}

	header := make([]byte, archiveHeaderLen)
	copy(header, archiveMagic)
	if _, err := rand.Read(header[len(archiveMagic):]); err != nil {
		return fmt.Errorf("generate archive nonce: %w", err)
	}
	if err := writeAll(dst, header); err != nil {
		return fmt.Errorf("write archive header: %w", err)
	}

	buf := make([]byte, archiveChunkSize)
	var counter uint32
	for {
		n, readErr := io.ReadFull(src, buf)
		if n > 0 {
			if counter == ^uint32(0) {
				return errors.New("encrypted backup exceeds the supported size")
			}
			if err := writeArchiveChunk(dst, gcm, header, counter, buf[:n]); err != nil {
				return err
			}
			counter++
		}

		switch readErr {
		case nil:
			continue
		case io.EOF, io.ErrUnexpectedEOF:
			if err := writeArchiveChunk(dst, gcm, header, counter, nil); err != nil {
				return fmt.Errorf("write archive end marker: %w", err)
			}
			return nil
		default:
			return fmt.Errorf("read database dump: %w", readErr)
		}
	}
}

// DecryptArchive authenticates each chunk and rejects truncated or appended
// data. Callers restore only after this function has completed successfully.
func DecryptArchive(dst io.Writer, src io.Reader, key []byte) error {
	gcm, err := newArchiveAEAD(key)
	if err != nil {
		return err
	}

	header := make([]byte, archiveHeaderLen)
	if _, err := io.ReadFull(src, header); err != nil || string(header[:len(archiveMagic)]) != archiveMagic {
		return errInvalidArchive
	}

	var counter uint32
	for {
		var lengthBytes [4]byte
		if _, err := io.ReadFull(src, lengthBytes[:]); err != nil {
			return errInvalidArchive
		}
		plainLen := binary.BigEndian.Uint32(lengthBytes[:])
		if plainLen > archiveChunkSize {
			return errInvalidArchive
		}

		sealed := make([]byte, int(plainLen)+gcm.Overhead())
		if _, err := io.ReadFull(src, sealed); err != nil {
			return errInvalidArchive
		}
		nonce, aad := archiveNonceAndAAD(header, counter, plainLen)
		plain, err := gcm.Open(nil, nonce, sealed, aad)
		if err != nil || uint32(len(plain)) != plainLen {
			return errInvalidArchive
		}
		if plainLen == 0 {
			var trailing [1]byte
			if n, err := src.Read(trailing[:]); n != 0 || err != io.EOF {
				return errInvalidArchive
			}
			return nil
		}
		if err := writeAll(dst, plain); err != nil {
			return fmt.Errorf("write decrypted backup: %w", err)
		}
		if counter == ^uint32(0) {
			return errInvalidArchive
		}
		counter++
	}
}

func EncryptFile(srcPath, dstPath string, key []byte) error {
	in, err := os.Open(srcPath)
	if err != nil {
		return fmt.Errorf("open dump for encryption: %w", err)
	}
	defer in.Close()

	out, err := os.OpenFile(dstPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("create encrypted backup: %w", err)
	}
	if err := EncryptArchive(out, in, key); err != nil {
		out.Close()
		os.Remove(dstPath)
		return err
	}
	if err := out.Sync(); err != nil {
		out.Close()
		os.Remove(dstPath)
		return fmt.Errorf("sync encrypted backup: %w", err)
	}
	if err := out.Close(); err != nil {
		os.Remove(dstPath)
		return fmt.Errorf("close encrypted backup: %w", err)
	}
	return nil
}

func DecryptFile(srcPath, dstPath string, key []byte) error {
	in, err := os.Open(srcPath)
	if err != nil {
		return fmt.Errorf("open encrypted backup: %w", err)
	}
	defer in.Close()

	out, err := os.OpenFile(dstPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("create temporary restore file: %w", err)
	}
	if err := DecryptArchive(out, in, key); err != nil {
		out.Close()
		os.Remove(dstPath)
		return fmt.Errorf("verify encrypted backup: %w", err)
	}
	if err := out.Sync(); err != nil {
		out.Close()
		os.Remove(dstPath)
		return fmt.Errorf("sync temporary restore file: %w", err)
	}
	if err := out.Close(); err != nil {
		os.Remove(dstPath)
		return fmt.Errorf("close temporary restore file: %w", err)
	}
	return nil
}

func dumpEncryptedToFile(ctx context.Context, databaseURL, destPath string, key []byte) error {
	tmpDir, err := os.MkdirTemp("", "kinetirx-encrypted-backup-")
	if err != nil {
		return fmt.Errorf("create temporary backup directory: %w", err)
	}
	defer os.RemoveAll(tmpDir)

	dumpPath := filepath.Join(tmpDir, "database.dump")
	if err := dumpToFile(ctx, databaseURL, dumpPath); err != nil {
		return err
	}
	archivePath := destPath + ".tmp"
	if err := EncryptFile(dumpPath, archivePath, key); err != nil {
		return err
	}
	if err := os.Rename(archivePath, destPath); err != nil {
		os.Remove(archivePath)
		return fmt.Errorf("publish encrypted backup: %w", err)
	}
	return nil
}

func newArchiveAEAD(key []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, errors.New("encrypted backups require a 32-byte server encryption key")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("initialize backup encryption: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("initialize backup authentication: %w", err)
	}
	return gcm, nil
}

func writeArchiveChunk(dst io.Writer, gcm cipher.AEAD, header []byte, counter uint32, plain []byte) error {
	plainLen := uint32(len(plain))
	nonce, aad := archiveNonceAndAAD(header, counter, plainLen)
	sealed := gcm.Seal(nil, nonce, plain, aad)
	var lengthBytes [4]byte
	binary.BigEndian.PutUint32(lengthBytes[:], plainLen)
	if err := writeAll(dst, lengthBytes[:]); err != nil {
		return fmt.Errorf("write archive chunk header: %w", err)
	}
	if err := writeAll(dst, sealed); err != nil {
		return fmt.Errorf("write archive chunk: %w", err)
	}
	return nil
}

func archiveNonceAndAAD(header []byte, counter, plainLen uint32) ([]byte, []byte) {
	nonce := make([]byte, 12)
	copy(nonce, header[len(archiveMagic):])
	binary.BigEndian.PutUint32(nonce[8:], counter)
	aad := make([]byte, archiveHeaderLen+8)
	copy(aad, header)
	binary.BigEndian.PutUint32(aad[archiveHeaderLen:], counter)
	binary.BigEndian.PutUint32(aad[archiveHeaderLen+4:], plainLen)
	return nonce, aad
}

func writeAll(dst io.Writer, data []byte) error {
	for len(data) > 0 {
		n, err := dst.Write(data)
		if err != nil {
			return err
		}
		if n == 0 {
			return io.ErrShortWrite
		}
		data = data[n:]
	}
	return nil
}
