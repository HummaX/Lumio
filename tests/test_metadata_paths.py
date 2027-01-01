"""Test production metadata path traversal and symlink guards directly."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from fastapi import HTTPException

from backend.metadata import resolve_metadata_asset


class MetadataPathTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='dc-metadata-paths-')
        self.addCleanup(self.tmp.cleanup)
        self.storage = Path(self.tmp.name) / 'storage'
        self.storage.mkdir()
        self.metadata = self.storage / 'metadata'
        self.metadata.mkdir()
        (self.metadata / 'video').mkdir()
        patcher = patch('backend.metadata.settings.STORAGE_DIR', str(self.storage))
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_existing_asset_stays_in_selected_video(self):
        result = resolve_metadata_asset('video', 'poster.jpg')
        self.assertEqual(result, (self.metadata / 'video/poster.jpg').resolve())

    def test_traversal_and_invalid_identifiers_are_rejected(self):
        for video, asset in [('video', '../../private'), ('video', '../other/poster.jpg'), ('../other', 'poster.jpg')]:
            with self.subTest(video=video, asset=asset):
                with self.assertRaises(HTTPException):
                    resolve_metadata_asset(video, asset)

    def test_symlinked_metadata_cannot_escape_storage(self):
        (self.metadata / 'video').rmdir()
        self.metadata.rmdir()
        outside = Path(self.tmp.name) / 'outside'
        outside.mkdir()
        try:
            self.metadata.symlink_to(outside, target_is_directory=True)
        except OSError:
            self.skipTest('Directory symlink creation requires privileges on this host')
        with self.assertRaises(HTTPException):
            resolve_metadata_asset('video', 'poster.jpg')


if __name__ == '__main__':
    unittest.main()
