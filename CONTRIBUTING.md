# Add a gym or improve its file

## Use a form

- **New location:** [Add a gym](https://github.com/hepnerthomas/gym-md/issues/new?template=add-gym.yml). Identify the specific branch and its public address, list the equipment you can confirm, and say how and when you checked. Even one confirmed piece of equipment is enough.
- **Existing location:** Open the location in the directory and choose **Update this gym**. Its file path is prefilled. You can also [open the update form](https://github.com/hepnerthomas/gym-md/issues/new?template=update-gym.yml) from the repository.
- **New photo:** Use the update form. Attach a photo you have permission to share or link the original public source, describe what it shows, and provide the date and credit. Use a public location or facility photo that can be shared without revealing anyone’s private information.

Both forms work with a GitHub account. Your submission is complete when you send the form. The project replies on that issue with a prepared branch. A maintainer uses its compare link to open the pull request, and another maintainer checks the evidence before it merges. To author the PR yourself, use the web editor or a fork as described below. If a gym’s equipment has changed, say what was added, removed, or corrected so the reviewer can compare it with the current file.

## Open a pull request directly

1. Fork the repo and make a branch from `master`. For a correction, edit the existing file in place. For a new branch location, copy [GYM.template.md](GYM.template.md) to `gyms/<country-code>/<city>/<location>/GYM.md`. Use a lowercase two-letter country code and lowercase hyphenated slugs, for example `gyms/gb/london/fitness-first-the-strand/GYM.md`.
2. Add the public address immediately below the heading. List one confirmed piece of equipment per bullet, with counts or weight ranges and units where known. Link to a source for that branch. A firsthand visit counts: give the visit date, identify what you saw, and link to the branch’s public location page.
3. Include photos in the optional **Photos** section. Keep previous evidence and append a dated link for each new photo, with a descriptive caption and credit when available. A photo-only contribution keeps the equipment list’s **Last checked** date intact. Change that date only if you checked the equipment itself.
4. Run the tests and build locally:

   ```sh
   python3 -m unittest discover -s tests
   python3 scripts/build.py
   ```

5. Push the branch to your fork and open a pull request against `hepnerthomas/gym-md:master`. Include what changed and a source. The GitHub web editor works too. Agents using an authorized GitHub CLI session can run `gh pr create --repo hepnerthomas/gym-md --base master --head YOUR_HANDLE:YOUR_BRANCH --title "Update gym inventory" --body-file /path/to/pr-description.md` after pushing to their fork.

See [The Strand’s inventory](gyms/gb/london/fitness-first-the-strand/GYM.md) for an example. Use location-specific evidence. If your source covers the whole chain, identify which items you saw at this location.

## Review and reuse

Thomas (@hepnerthomas), Srijith (@Jith1312), and Nate (@NathanAB) are the designated reviewers. A change needs one independent maintainer approval and a passing directory check to merge.

Original inventory contributions use [CC0 1.0](gyms/LICENSE). Write facts and captions in your own words. Linked third-party material keeps its original license.
