import json
import unittest

from history import LAYERS, OUT, artwork_blob, git, snapshot, visual_key


def commit_key(sha):
    return visual_key(*snapshot(artwork_blob(sha)))


class BoardHistory(unittest.TestCase):
    def test_metadata(self):
        a = '<a class="stamp" href="old"><text>P/N DEADBEE</text></a>'
        b = '''<g class="stamp" data-sha="0123456"><text>P/N 0123456</text>
               <g class="stamp-alt"><text>2026-12-20</text></g></g>'''
        a += '<text>REV 88 · S/N DEADBEE</text><rect x="1" y="2"/>'
        b += '<text>REV 89 · S/N 0123456</text><g><rect role="button" y="2" x="1"/></g>'
        self.assertEqual(visual_key(a, 'box'), visual_key(b, 'box'))

    def test_styling_and_references(self):
        bare = '<text>PART</text>'
        wrapped = '<g id="handle"><text class="emboss-line">PART</text></g>'
        self.assertEqual(visual_key(bare, 'box'), visual_key(wrapped, 'box'))
        for extra in ('<use href="#handle"/>', '<rect clip-path="url(#handle)"/>',
                      '<style>.emboss-line {fill:red}</style>', '<style>#handle {opacity:0}</style>'):
            self.assertNotEqual(visual_key(bare + extra, 'box'), visual_key(wrapped + extra, 'box'))
        self.assertNotEqual(visual_key(bare, 'box'), visual_key('<text class="silk-name">PART</text>', 'box'))

    def test_mask_clipping(self):
        bounds = 'x="1" y="2" width="10" height="20"'
        mask = f'<mask maskUnits="userSpaceOnUse"><rect {bounds} fill="#fff"/></mask>'
        explicit = mask.replace('<mask', f'<mask {bounds}')
        key = visual_key(mask, 'box')
        self.assertEqual(key, visual_key(explicit, 'box'))
        self.assertNotEqual(key, visual_key(explicit.replace('width="10"', 'width="9"', 1), 'box'))
        for change in ('<rect x="12" width="2" height="2" fill="#fff"/>', '<use href="#extra"/>'):
            self.assertNotEqual(visual_key(mask.replace('</mask>', change + '</mask>'), 'box'),
                                visual_key(explicit.replace('</mask>', change + '</mask>'), 'box'))

    def test_historical_pairs(self):
        self.assertEqual(commit_key('d0b2363'), commit_key('02f1dac'))
        self.assertEqual(commit_key('595b35e'), commit_key('deb6400'))
        self.assertNotEqual(commit_key('d0b4293'), commit_key('421022e'))
        self.assertNotEqual(commit_key('314109b'), commit_key('96a9df2'))

    def test_artwork(self):
        body = '<rect x="1" fill="red"/><text>CPU</text><use href="#fan"/>'
        key = visual_key(body, '0 0 10 10')
        self.assertNotEqual(key, visual_key(body, '0 0 10 11'))
        for before, after in [('1', '2'), ('red', 'blue'), ('CPU', 'RAM'), ('#fan', '#disk')]:
            self.assertNotEqual(key, visual_key(body.replace(before, after), '0 0 10 10'))

    def test_generated_history(self):
        commits = git('rev-list', '--reverse', '--topo-order', 'HEAD').splitlines()
        versions = json.loads((OUT / 'index.json').read_text(encoding='utf-8'))
        positions = [v['ordinal'] for v in versions]
        self.assertEqual(positions, sorted(set(positions)))
        self.assertGreater(positions[0], 1)
        self.assertEqual(positions[-1], int(git('rev-list', '--count', 'HEAD')))
        for v in versions:
            self.assertTrue(commits[v['ordinal'] - 1].startswith(v['sha']), v)
        self.assertTrue(versions[0]['sha'].startswith('772da08'))
        self.assertNotIn('file', versions[-1])
        self.assertEqual({v['file'] for v in versions[:-1]}, {p.name for p in OUT.glob('*.svg')})
        for v in versions[:-1]:
            data = (OUT / v['file']).read_bytes()
            self.assertEqual(len(data), v['size'])
            self.assertFalse(any(layer.encode() in data for layer in LAYERS))
        archived = {v['sha'][:7] for v in versions[:-1]}
        live_key = commit_key('HEAD')
        for sha in ('01695b2', 'cbd3889', '7e5e8f4', 'd0b2363', '595b35e', 'd0b4293', '421022e'):
            self.assertEqual(sha in archived, commit_key(sha) != live_key, sha)
        self.assertFalse({'e9df61d', 'c6f5b11', 'b8bda0f', '02f1dac', 'deb6400'} & archived)


if __name__ == '__main__':
    unittest.main()
