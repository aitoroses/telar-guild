#!/usr/bin/env bash
# Fails on personal strings in tracked files: a banned word, a home path, an email address.
# A word is banned by its hash only: printf '%s' <word> | shasum -a 256
# A token is a lowercased run of [a-z0-9], and each camelCase piece of a run.
# Allowed: noreply addresses, RFC 2606/6761 reserved domains, git@host: and URL remotes with userinfo, and the owner's
# GitHub handle aitoroses in repo URLs and the pin, which is the public repos' own address.
set -euo pipefail
export LC_ALL=C

failures=$(git -c core.fsmonitor=false ls-files -z | perl -0 -ne '
  BEGIN {
    use Digest::SHA qw(sha256_hex);
    %banned = map { $_ => 1 } qw(
      1aba975c4ac5db01e1f58cd4330e2012b2c9ee921e19887bdd26e866d7a744ee
      22d4b01703ebdd545402bad1ce3476abd2d365b1e0383ae8b552dd7074baa10b
      fc68b476e0f98e8e344a1647ffb4989fd1cf0f33157b8799f2f182cbeadf1679
    );
    $reserved = qr/(?:^|\.)(?:example\.(?:com|net|org)|invalid|test|example|localhost)$/i;
  }
  chomp(my $file = $_);
  open(my $fh, "<", $file) or next;
  my $text = do { local $/; <$fh> };
  next if index($text, "\0") >= 0;
  my $n = 0;
  for my $line (split /\n/, $text) {
    $n++;
    for my $run ($line =~ /[A-Za-z0-9]+/g) {
      if (!exists $hit{$run}) {
        $hit{$run} = grep { exists $banned{sha256_hex(lc $_)} }
          $run, $run =~ /[A-Z]?[a-z0-9]+|[A-Z]+(?![a-z])/g;
      }
      if ($hit{$run}) {
        print "$file:$n: a personal name: use a neutral name\n";
        last;
      }
    }
    while ($line =~ m{/(?:Users|home)/([A-Za-z0-9._-]+)/}g) {
      print "$file:$n: a home path ($1): use a neutral name\n" unless $1 =~ /^\.+$/;
    }
    while ($line =~ /([A-Za-z0-9._%+-]+@([A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}))(?![A-Za-z0-9-])/g) {
      my ($address, $domain) = ($1, $2);
      next if $address =~ /noreply/i || $domain =~ $reserved;
      next if substr($line, 0, $-[0]) =~ m{\b(?:https?|ssh|git)://[^/\s]*$}i;
      next if substr($line, $+[0]) =~ m{^(?:\.[A-Za-z0-9-]+)*:[^\s:]*/};
      print "$file:$n: an email address ($address): use a neutral name\n";
    }
  }
' | sort -u)

if [[ -n $failures ]]; then
  printf '%s\n' "$failures" >&2
  exit 1
fi
echo "personal: $(git -c core.fsmonitor=false ls-files | wc -l | tr -d ' ') tracked files name no person, account or machine"
